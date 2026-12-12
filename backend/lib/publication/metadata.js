import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export class PublicationMetadataError extends Error {
    constructor(code) {
        super(code);
        this.name = 'PublicationMetadataError';
        this.code = code;
    }
}

export function cleanPdfText(text) {
    return String(text ?? '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/\f/g, '\n')
        .replace(/[^\S\n]+$/gm, '')
        .trim();
}

export function stripKnownHeading(text, heading) {
    const lines = cleanPdfText(text).split('\n');

    if (
        lines[0]?.trim().toLowerCase() ===
        heading.toLowerCase()
    ) {
        return lines.slice(1).join('\n').trim();
    }

    return lines.join('\n').trim();
}

export function normalizeTitle(text) {
    return cleanPdfText(text)
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/[ \t]+/g, ' ')
        .trim();
}

export function normalizeParagraphs(text) {
    return cleanPdfText(text)
        .split(/\n[ \t]*\n+/)
        .map(paragraph =>
            paragraph
                .replace(/\n/g, ' ')
                .replace(/[ \t]+/g, ' ')
                .trim()
        )
        .filter(Boolean)
        .join('\n\n');
}

export function buildDeweyKeywords(record) {
    return Object.freeze([
        ...new Set(
            [
                record.class_name,
                record.division_name,
                record.section_name
            ]
                .filter(value =>
                    value !== null &&
                    value !== undefined &&
                    String(value).trim() !== ''
                )
                .map(value => String(value).trim())
        )
    ]);
}

export function selectJournalSection(record) {
    let selected;

    switch (record.review_outcome) {
        case 'acceptable':
            selected = record.ojs_section_default_id;
            break;

        case 'unacceptable':
            selected = record.ojs_section_unacceptable_id;
            break;

        default:
            throw new PublicationMetadataError(
                'publication_invalid_review_outcome'
            );
    }

    if (
        typeof selected !== 'number' &&
        (
            typeof selected !== 'string' ||
            !/^[1-9]\d*$/.test(selected)
        )
    ) {
        throw new PublicationMetadataError(
            'publication_invalid_journal_section'
        );
    }

    const sectionId = Number(selected);

    if (
        !Number.isSafeInteger(sectionId) ||
        sectionId <= 0
    ) {
        throw new PublicationMetadataError(
            'publication_invalid_journal_section'
        );
    }

    return sectionId;
}

function isInside(root, candidate) {
    const relative = path.relative(root, candidate);

    return (
        relative !== '' &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative)
    );
}

export function resolveMetadataPdf(uploadRoot, storagePath) {
    if (
        typeof uploadRoot !== 'string' ||
        !path.isAbsolute(uploadRoot) ||
        typeof storagePath !== 'string' ||
        !storagePath.trim() ||
        storagePath.includes('\0') ||
        path.isAbsolute(storagePath)
    ) {
        throw new PublicationMetadataError(
            'publication_invalid_metadata_path'
        );
    }

    const root = path.resolve(uploadRoot);
    const candidate = path.resolve(root, storagePath);

    if (!isInside(root, candidate)) {
        throw new PublicationMetadataError(
            'publication_metadata_path_outside_root'
        );
    }

    let realRoot;
    let realFile;
    let stats;

    try {
        realRoot = fs.realpathSync(root);
        realFile = fs.realpathSync(candidate);
        stats = fs.statSync(realFile);
    } catch {
        throw new PublicationMetadataError(
            'publication_metadata_file_unavailable'
        );
    }

    if (!isInside(realRoot, realFile)) {
        throw new PublicationMetadataError(
            'publication_metadata_path_outside_root'
        );
    }

    if (!stats.isFile() || stats.size < 5) {
        throw new PublicationMetadataError(
            'publication_invalid_metadata_file'
        );
    }

    const header = Buffer.alloc(5);
    let fd;

    try {
        fd = fs.openSync(realFile, 'r');

        if (
            fs.readSync(fd, header, 0, 5, 0) !== 5 ||
            header.toString('ascii') !== '%PDF-'
        ) {
            throw new PublicationMetadataError(
                'publication_invalid_metadata_pdf'
            );
        }
    } finally {
        if (fd !== undefined) {
            fs.closeSync(fd);
        }
    }

    return realFile;
}

export function pdfToText(pdfPath) {
    try {
        return execFileSync(
            'pdftotext',
            ['-enc', 'UTF-8', pdfPath, '-'],
            {
                encoding: 'utf8',
                maxBuffer: 5 * 1024 * 1024,
                timeout: 30000,
                stdio: ['ignore', 'pipe', 'pipe']
            }
        );
    } catch {
        throw new PublicationMetadataError(
            'publication_metadata_extraction_failed'
        );
    }
}

export function extractSubmissionTitle(
    titlePath,
    extractText = pdfToText
) {
    return normalizeTitle(
        stripKnownHeading(
            extractText(titlePath),
            'Submission Title'
        )
    );
}

export function submissionTitleForNotification(storagePath) {
    try {
        const uploadRoot = process.env.UPLOAD_ROOT
            ? path.resolve(process.env.UPLOAD_ROOT)
            : '/var/lib/alexandria-review/uploads';

        const titlePath = resolveMetadataPdf(
            uploadRoot,
            storagePath
        );

        const title = extractSubmissionTitle(titlePath);

        if (!title) {
            throw new PublicationMetadataError(
                'publication_empty_title'
            );
        }

        return title;
    } catch (err) {
        console.warn(
            '[notification] manuscript title unavailable',
            { code: err.code || 'title_extraction_failed' }
        );

        return 'Not available';
    }
}

export function preparePublicationMetadata({
    record,
    uploadRoot,
    extractText = pdfToText
} = {}) {
    if (
        !record ||
        typeof record !== 'object' ||
        Array.isArray(record) ||
        typeof extractText !== 'function'
    ) {
        throw new PublicationMetadataError(
            'publication_invalid_metadata_input'
        );
    }

    const sectionId = selectJournalSection(record);

    const titlePath = resolveMetadataPdf(
        uploadRoot,
        record.title_storage_path
    );

    const abstractPath = resolveMetadataPdf(
        uploadRoot,
        record.abstract_storage_path
    );

    const title = extractSubmissionTitle(titlePath, extractText);

    const abstract = normalizeParagraphs(
        stripKnownHeading(
            extractText(abstractPath),
            'Abstract'
        )
    );

    if (!title) {
        throw new PublicationMetadataError(
            'publication_empty_title'
        );
    }

    if (!abstract) {
        throw new PublicationMetadataError(
            'publication_empty_abstract'
        );
    }

    return Object.freeze({
        title,
        abstract,
        keywords: buildDeweyKeywords(record),
        sectionId,
        reviewOutcome: record.review_outcome
    });
}


export function prepareAuthorMetadata({
    record,
    uploadRoot,
    extractText = pdfToText
} = {}) {
    if (
        !record ||
        typeof record !== 'object' ||
        typeof extractText !== 'function'
    ) {
        throw new PublicationMetadataError(
            'publication_invalid_author_input'
        );
    }

    const namesPath = resolveMetadataPdf(
        uploadRoot,
        record.names_storage_path
    );

    const authorText = stripKnownHeading(
        extractText(namesPath),
        'Author Names and Affiliations'
    );

    if (!authorText.trim()) {
        throw new PublicationMetadataError(
            'publication_empty_author_information'
        );
    }

    const correspondenceEmail = String(
        record.author_email ||
        ''
    ).trim();

    if (
        correspondenceEmail.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
            correspondenceEmail
        )
    ) {
        throw new PublicationMetadataError(
            'publication_invalid_author_email'
        );
    }

    return Object.freeze({
        authorText,
        correspondenceEmail
    });
}
