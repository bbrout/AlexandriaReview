import {
    createHash
} from 'node:crypto';

import {
    open,
    realpath
} from 'node:fs/promises';

import {
    constants
} from 'node:fs';

import path from 'node:path';

function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

function positiveId(value) {
    require(
        ['number', 'string'].includes(typeof value) &&
        /^[1-9]\d*$/.test(String(value)) &&
        Number.isSafeInteger(Number(value)),
        'publication_input_identifier_invalid'
    );

    return Number(value);
}

export function validatePublicationInputs(
    record,
    expectedJobId
) {
    require(
        record &&
        typeof record === 'object',
        'publication_input_missing'
    );

    const jobId = positiveId(record.job_id);
    const contractId = positiveId(record.contract_id);
    const authorId = positiveId(record.author_id);
    const reviewerId = positiveId(record.reviewer_id);
    const submissionId = positiveId(record.submission_id);
    const journalId = positiveId(record.selected_journal_id);

    require(
        jobId === positiveId(expectedJobId),
        'publication_input_job_mismatch'
    );

    require(
        positiveId(record.job_submission_id) ===
            submissionId &&
        positiveId(record.job_journal_id) ===
            journalId,
        'publication_input_identity_mismatch'
    );

    require(
        record.integration_type === 'ojs',
        'publication_input_integration_invalid'
    );

    require(
        record.integration_identifier ===
            'ar-contract-' + contractId +
            '-submission-' + submissionId +
            '-journal-' + journalId,
        'publication_input_integration_identity_invalid'
    );

    require(
        ['queued', 'retry_pending', 'running', 'scheduled']
            .includes(record.job_status),
        'publication_input_job_state_invalid'
    );

    require(
        record.contract_status === 'active' &&
        Number(record.escrow_locked) === 1 &&
        record.settlement_status === 'not_started',
        'publication_input_contract_state_invalid'
    );

    require(
        ['acceptable', 'unacceptable']
            .includes(record.review_outcome),
        'publication_input_review_outcome_invalid'
    );

    require(
        ['uploaded', 'submitted', 'under_review', 'reviewed']
            .includes(record.submission_status),
        'publication_input_submission_state_invalid'
    );

    require(
        Number(record.email_verified) === 1 &&
        typeof record.author_email === 'string' &&
        record.author_email.trim().length > 0,
        'publication_input_author_email_unverified'
    );

    for (const field of [
        'title_storage_path',
        'abstract_storage_path',
        'names_storage_path'
    ]) {
        require(
            typeof record[field] === 'string' &&
            record[field].trim().length > 0,
            'publication_input_metadata_missing'
        );
    }

    require(
        typeof record.package_sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(record.package_sha256),
        'publication_input_package_hash_invalid'
    );

    const bytes = Number(record.package_bytes);

    require(
        Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        bytes <= 32 * 1024 * 1024,
        'publication_input_package_size_invalid'
    );

    return Object.freeze({
        jobId,
        contractId,
        authorId,
        reviewerId,
        submissionId,
        journalId,
        reviewOutcome: record.review_outcome,
        packageSha256: record.package_sha256,
        packageBytes: bytes
    });
}

export async function verifyPublicationSource({
    uploadRoot,
    inputs
}) {
    const root = await realpath(uploadRoot);

    const expected = path.join(
        root,
        'authors',
        String(positiveId(inputs.authorId)),
        'submissions',
        String(positiveId(inputs.submissionId)),
        'final-package.pdf'
    );

    const resolved = await realpath(expected);

    require(
        resolved === expected &&
        resolved.startsWith(root + path.sep),
        'publication_source_path_invalid'
    );

    const handle = await open(
        expected,
        constants.O_RDONLY |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK
    );

    try {
        const before = await handle.stat();

        require(
            before.isFile() &&
            before.nlink === 1,
            'publication_source_not_regular'
        );

        require(
            before.size === inputs.packageBytes &&
            before.size > 0 &&
            before.size <= 32 * 1024 * 1024,
            'publication_source_size_mismatch'
        );

        const hash = createHash('sha256');

        const buffer = Buffer.allocUnsafe(65536);

        let total = 0;
        let header = null;

        while (total < before.size) {
            const length = Math.min(
                buffer.length,
                before.size - total
            );

            const { bytesRead } = await handle.read(
                buffer,
                0,
                length,
                total
            );

            require(
                bytesRead > 0,
                'publication_source_truncated'
            );

            if (header === null) {
                header = buffer
                    .subarray(0, Math.min(5, bytesRead))
                    .toString('ascii');
            }

            hash.update(
                buffer.subarray(0, bytesRead)
            );

            total += bytesRead;
        }

        const after = await handle.stat();

        require(
            before.size === after.size &&
            before.ino === after.ino &&
            before.dev === after.dev &&
            before.mtimeMs === after.mtimeMs &&
            before.ctimeMs === after.ctimeMs &&
            after.nlink === 1,
            'publication_source_changed'
        );

        require(
            header === '%PDF-',
            'publication_source_not_pdf'
        );

        require(
            hash.digest('hex') ===
                inputs.packageSha256,
            'publication_source_checksum_mismatch'
        );

        return expected;

    } finally {
        await handle.close();
    }
}

export function createPublicationInputLoader({
    db,
    uploadRoot =
        '/var/lib/alexandria-review/uploads',
    verifySource = verifyPublicationSource
} = {}) {
    require(
        typeof db?.execute === 'function',
        'publication_input_database_required'
    );

    async function load(value) {
        const jobId = positiveId(value);

        const [rows] = await db.execute(`
            SELECT
                p.id AS job_id,
                p.status AS job_status,
                p.milestone,
                p.ar_submission_id AS job_submission_id,
                p.journal_id AS job_journal_id,
                p.integration_type,
                p.integration_identifier,
                p.package_sha256,
                p.package_bytes,
                p.remote_issue_id,

                c.id AS contract_id,
                c.author_id,
                c.reviewer_id,
                c.submission_id,
                c.selected_journal_id,
                c.contract_status,
                c.escrow_locked,
                c.review_outcome,
                c.settlement_status,

                a.author_email,
                a.email_verified,

                s.title_storage_path,
                s.abstract_storage_path,
                s.names_storage_path,
                s.status AS submission_status,

                dc.name AS class_name,
                dd.name AS division_name,
                ds.name AS section_name

            FROM publication_jobs p

            JOIN author_reviewer_contracts c
              ON c.id = p.contract_id

            JOIN authors a
              ON a.id = c.author_id

            JOIN submissions s
              ON s.id = c.submission_id
             AND s.author_id = c.author_id

            JOIN journals j
              ON j.id = c.selected_journal_id

            LEFT JOIN dewey_class dc
              ON dc.code COLLATE utf8mb4_unicode_ci =
                 s.class_code COLLATE utf8mb4_unicode_ci

            LEFT JOIN dewey_division dd
              ON dd.code COLLATE utf8mb4_unicode_ci =
                 s.division_code COLLATE utf8mb4_unicode_ci

            LEFT JOIN dewey_section ds
              ON ds.code COLLATE utf8mb4_unicode_ci =
                 s.section_code COLLATE utf8mb4_unicode_ci

            WHERE p.id = ?
        `, [jobId]);

        require(
            rows.length === 1,
            'publication_input_record_not_unique'
        );

        const record = Object.freeze({
            ...rows[0]
        });

        const inputs =
            validatePublicationInputs(
                record,
                jobId
            );

        const source = await verifySource({
            uploadRoot,
            inputs
        });

        return Object.freeze({
            ...inputs,
            source,
            uploadRoot,
            record
        });
    }

    return Object.freeze({ load });
}
