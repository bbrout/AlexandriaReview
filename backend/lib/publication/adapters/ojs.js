import { validateNativeConfiguration } from '../ojs-configuration.js';
import { createContributorOperations } from '../ojs-contributors.js';
import { createJournalHttp } from '../http.js';
import { createHash } from 'node:crypto';

const requiredCapabilities = Object.freeze([
    'handshake',
    'galley_schema_extension',
    'galley_creation',
    'galley_attachment',
    'galley_checksum',
    'idempotent_galley_creation',
    'idempotent_galley_attachment'
]);

const optionalCapabilities = Object.freeze([
    'idempotent_submission_creation',
    'submission_file_attachment',
    'submission_file_checksum',
    'idempotent_submission_file_attachment',
    'automated_publication'
]);

export class OjsAdapterError extends Error {
    constructor(code) {
        super(code);
        this.name = 'OjsAdapterError';
        this.code = code;
    }
}

export function validateOjsCapabilities(data) {
    if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data)
    ) {
        throw new OjsAdapterError(
            'invalid_capability_response'
        );
    }

    if (data.integration !== 'alexandriaReview') {
        throw new OjsAdapterError(
            'unsupported_journal_integration'
        );
    }

    if (data.protocol_version !== 1) {
        throw new OjsAdapterError(
            'unsupported_protocol_version'
        );
    }

    const advertised = data.capabilities;

    if (
        !advertised ||
        typeof advertised !== 'object' ||
        Array.isArray(advertised)
    ) {
        throw new OjsAdapterError(
            'invalid_capability_declaration'
        );
    }

    const capabilities = {};

    for (const name of [
        ...requiredCapabilities,
        ...optionalCapabilities
    ]) {
        if (
            Object.hasOwn(advertised, name) &&
            typeof advertised[name] !== 'boolean'
        ) {
            throw new OjsAdapterError(
                'invalid_capability_value'
            );
        }

        capabilities[name] =
            Object.hasOwn(advertised, name) &&
            advertised[name] === true;
    }

    if (!capabilities.handshake) {
        throw new OjsAdapterError(
            'journal_handshake_not_supported'
        );
    }

    const missingCapabilities =
        requiredCapabilities.filter(
            name => !capabilities[name]
        );

    const galleyOperationsReady =
        missingCapabilities.length === 0;

    const submissionRecoveryReady =
        capabilities.idempotent_submission_creation;

    const submissionFileOperationsReady =
        submissionRecoveryReady &&
        capabilities.submission_file_attachment &&
        capabilities.submission_file_checksum &&
        capabilities.idempotent_submission_file_attachment;

    const automatedPublicationReady =
        galleyOperationsReady &&
        submissionRecoveryReady &&
        submissionFileOperationsReady &&
        capabilities.automated_publication;

    return Object.freeze({
        integration: 'ojs',
        protocolVersion: 1,
        capabilities: Object.freeze(capabilities),
        missingCapabilities:
            Object.freeze(missingCapabilities),
        galleyOperationsReady,
        submissionRecoveryReady,
        submissionFileOperationsReady,
        automatedPublicationReady
    });
}

export function createOjsAdapter({
    baseUrl,
    token,
    timeoutMs,
    maxResponseBytes,
    fetchImpl
} = {}) {
    const http = createJournalHttp({
        baseUrl,
        token,
        timeoutMs,
        maxResponseBytes,
        fetchImpl
    });

    async function createSubmission({
        integrationIdentifier,
        sectionId,
        locale
    } = {}) {
        if (
            typeof integrationIdentifier !== 'string' ||
            !/^[A-Za-z0-9._:-]{1,128}$/.test(integrationIdentifier) ||
            !Number.isSafeInteger(sectionId) ||
            sectionId <= 0 ||
            typeof locale !== 'string' ||
            !/^[A-Za-z0-9_-]{2,14}$/.test(locale)
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_submission_parameters'
            );
        }

        const capabilities = await discoverCapabilities();

        if (
            !capabilities.submissionRecoveryReady ||
            !capabilities.galleyOperationsReady
        ) {
            throw new OjsAdapterError(
                'ojs_submission_recovery_unavailable'
            );
        }

        const response = await http.request(
            'api/v1/submissions/ar-create',
            {
                method: 'POST',
                json: {
                    ar_identifier: integrationIdentifier,
                    sectionId,
                    locale
                }
            }
        );

        const data = response.data;

        if (
            ![200, 201].includes(response.status) ||
            !data ||
            typeof data !== 'object' ||
            Array.isArray(data) ||
            data.ar_identifier !== integrationIdentifier ||
            !Number.isSafeInteger(data.submission_id) ||
            data.submission_id <= 0 ||
            !Number.isSafeInteger(data.publication_id) ||
            data.publication_id <= 0 ||
            typeof data.created !== 'boolean' ||
            data.created !== (response.status === 201)
        ) {
            const error = new OjsAdapterError(
                'ojs_invalid_submission_creation_response'
            );

            error.outcomeUnknown = true;

            throw error;
        }

        return Object.freeze({
            integrationIdentifier,
            remoteSubmissionId: String(data.submission_id),
            remotePublicationId: String(data.publication_id),
            created: data.created,
            recovered: !data.created
        });
    }

    function metadataPath(remoteSubmissionId, remotePublicationId) {
        for (const id of [
            remoteSubmissionId,
            remotePublicationId
        ]) {
            if (
                typeof id !== 'string' ||
                !/^[1-9][0-9]*$/.test(id) ||
                !Number.isSafeInteger(Number(id))
            ) {
                throw new OjsAdapterError(
                    'ojs_invalid_metadata_identity'
                );
            }
        }

        return (
            `api/v1/submissions/${remoteSubmissionId}` +
            `/publications/${remotePublicationId}`
        );
    }

    function validateMetadataLocale(locale) {
        if (
            typeof locale !== 'string' ||
            !/^[A-Za-z0-9_-]{2,14}$/.test(locale)
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_metadata_locale'
            );
        }
    }

    function validateExpectedMetadata(metadata) {
        if (
            !metadata ||
            typeof metadata !== 'object' ||
            Array.isArray(metadata) ||
            typeof metadata.title !== 'string' ||
            !metadata.title.trim() ||
            typeof metadata.abstract !== 'string' ||
            !metadata.abstract.trim() ||
            !Array.isArray(metadata.keywords) ||
            metadata.keywords.some(
                value =>
                    typeof value !== 'string' ||
                    !value.trim()
            ) ||
            new Set(metadata.keywords).size !==
                metadata.keywords.length ||
            !Number.isSafeInteger(metadata.sectionId) ||
            metadata.sectionId <= 0
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_metadata_parameters'
            );
        }
    }

    async function readMetadata({
        remoteSubmissionId,
        remotePublicationId,
        locale
    } = {}) {
        validateMetadataLocale(locale);

        const endpoint = metadataPath(
            remoteSubmissionId,
            remotePublicationId
        );

        const response = await http.request(endpoint);
        const data = response.data;

        if (
            response.status !== 200 ||
            !data ||
            typeof data !== 'object' ||
            Array.isArray(data) ||
            data.id !== Number(remotePublicationId) ||
            data.submissionId !== Number(remoteSubmissionId) ||
            !Number.isSafeInteger(data.sectionId) ||
            data.sectionId <= 0
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_metadata_readback'
            );
        }

        const title = data.title?.[locale] ?? '';
        const abstract = data.abstract?.[locale] ?? '';
        const keywords = data.keywords?.[locale] ?? [];

        if (
            typeof title !== 'string' ||
            typeof abstract !== 'string' ||
            !Array.isArray(keywords) ||
            keywords.some(
                value => typeof value !== 'string'
            )
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_metadata_readback'
            );
        }

        return Object.freeze({
            remoteSubmissionId,
            remotePublicationId,
            locale,
            title,
            abstract,
            keywords: Object.freeze([...keywords]),
            sectionId: data.sectionId
        });
    }

    function metadataMatches(actual, expected) {
        return (
            actual.title === expected.title &&
            actual.abstract === expected.abstract &&
            actual.sectionId === expected.sectionId &&
            actual.keywords.length === expected.keywords.length &&
            new Set(actual.keywords).size ===
                actual.keywords.length &&
            expected.keywords.every(
                keyword => actual.keywords.includes(keyword)
            )
        );
    }

    async function deliverMetadata({
        remoteSubmissionId,
        remotePublicationId,
        locale,
        metadata
    } = {}) {
        validateExpectedMetadata(metadata);
        validateMetadataLocale(locale);

        const endpoint = metadataPath(
            remoteSubmissionId,
            remotePublicationId
        );

        const expected = Object.freeze({
            title: metadata.title,
            abstract: metadata.abstract,
            keywords: Object.freeze([...metadata.keywords]),
            sectionId: metadata.sectionId
        });

        const identity = {
            remoteSubmissionId,
            remotePublicationId,
            locale
        };

        const existing = await readMetadata(identity);

        if (metadataMatches(existing, expected)) {
            return Object.freeze({
                ...existing,
                verified: true,
                updated: false
            });
        }

        const response = await http.request(endpoint, {
            method: 'PUT',
            json: {
                title: {
                    [locale]: expected.title
                },
                abstract: {
                    [locale]: expected.abstract
                },
                keywords: {
                    [locale]: expected.keywords
                },
                sectionId: expected.sectionId
            }
        });

        if (response.status !== 200) {
            const error = new OjsAdapterError(
                'ojs_unexpected_metadata_update_status'
            );

            error.outcomeUnknown = true;
            throw error;
        }

        let verified;

        try {
            verified = await readMetadata(identity);
        } catch (error) {
            const failure = new OjsAdapterError(
                'ojs_metadata_verification_failed'
            );

            failure.outcomeUnknown = true;
            throw failure;
        }

        if (!metadataMatches(verified, expected)) {
            const error = new OjsAdapterError(
                'ojs_metadata_verification_mismatch'
            );

            error.outcomeUnknown = true;
            throw error;
        }

        return Object.freeze({
            ...verified,
            verified: true,
            updated: true
        });
    }


    function submissionFilePath({
        integrationIdentifier,
        remoteSubmissionId,
        remotePublicationId
    }) {
        if (
            typeof integrationIdentifier !== 'string' ||
            !/^[A-Za-z0-9._:-]{1,128}$/.test(integrationIdentifier)
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_submission_file_identifier'
            );
        }

        return metadataPath(
            remoteSubmissionId,
            remotePublicationId
        ) + '/ar-submission-file';
    }

    function validatePackageEvidence(sha256, bytes) {
        if (
            typeof sha256 !== 'string' ||
            !/^[a-f0-9]{64}$/.test(sha256) ||
            !Number.isSafeInteger(bytes) ||
            bytes <= 0
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_package_evidence'
            );
        }
    }

    function normalizeSubmissionFile(
        response,
        expected,
        mutating
    ) {
        const { status, data } = response;

        const validId = value =>
            Number.isSafeInteger(value) && value > 0;

        if (
            !(mutating ? [200, 201] : [200]).includes(status) ||
            !data ||
            typeof data !== 'object' ||
            Array.isArray(data) ||
            data.ar_identifier !== expected.integrationIdentifier ||
            data.submission_id !== Number(expected.remoteSubmissionId) ||
            data.publication_id !== Number(expected.remotePublicationId) ||
            !validId(data.submission_file_id) ||
            !validId(data.file_id) ||
            data.sha256 !== expected.sha256 ||
            data.bytes !== expected.bytes ||
            typeof data.created !== 'boolean' ||
            data.created !== (status === 201)
        ) {
            const error = new OjsAdapterError(
                'ojs_invalid_submission_file_evidence'
            );

            error.outcomeUnknown = mutating;
            throw error;
        }

        return Object.freeze({
            integrationIdentifier: expected.integrationIdentifier,
            remoteSubmissionId: expected.remoteSubmissionId,
            remotePublicationId: expected.remotePublicationId,
            remoteSubmissionFileId: String(data.submission_file_id),
            remoteStorageFileId: String(data.file_id),
            sha256: data.sha256,
            bytes: data.bytes,
            created: data.created,
            recovered: !data.created
        });
    }

    async function readSubmissionFileChecksum({
        integrationIdentifier,
        remoteSubmissionId,
        remotePublicationId,
        sha256,
        bytes
    } = {}) {
        const expected = {
            integrationIdentifier,
            remoteSubmissionId,
            remotePublicationId,
            sha256,
            bytes
        };

        const endpoint = submissionFilePath(expected);
        validatePackageEvidence(sha256, bytes);

        const response = await http.request(
            endpoint + '/checksum',
            {
                query: {
                    ar_identifier: integrationIdentifier
                }
            }
        );

        return Object.freeze({
            ...normalizeSubmissionFile(
                response,
                expected,
                false
            ),
            verified: true
        });
    }

    async function attachSubmissionFile({
        integrationIdentifier,
        remoteSubmissionId,
        remotePublicationId,
        sha256,
        bytes,
        pdf,
        genreId
    } = {}) {
        const expected = {
            integrationIdentifier,
            remoteSubmissionId,
            remotePublicationId,
            sha256,
            bytes
        };

        const endpoint = submissionFilePath(expected);
        validatePackageEvidence(sha256, bytes);

        if (
            !(pdf instanceof Uint8Array) ||
            pdf.byteLength !== bytes
        ) {
            throw new OjsAdapterError(
                'ojs_local_package_size_mismatch'
            );
        }

        // Snapshot the bytes before any asynchronous operation.
        const packageData = Buffer.from(pdf);

        if (
            !packageData.subarray(0, 5).equals(Buffer.from('%PDF-'))
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_local_pdf'
            );
        }

        if (
            createHash('sha256')
                .update(packageData)
                .digest('hex') !== sha256
        ) {
            throw new OjsAdapterError(
                'ojs_local_package_checksum_mismatch'
            );
        }

        if (
            genreId !== undefined &&
            (!Number.isSafeInteger(genreId) || genreId <= 0)
        ) {
            throw new OjsAdapterError(
                'ojs_invalid_submission_file_genre'
            );
        }

        const capabilities = await discoverCapabilities();

        if (!capabilities.submissionFileOperationsReady) {
            throw new OjsAdapterError(
                'ojs_submission_file_operations_unavailable'
            );
        }

        const form = new FormData();

        form.set('ar_identifier', integrationIdentifier);
        form.set('sha256', sha256);

        if (genreId !== undefined) {
            form.set('genre_id', String(genreId));
        }

        form.set(
            'file',
            new Blob(
                [packageData],
                { type: 'application/pdf' }
            ),
            'AR-publication-package.pdf'
        );

        const response = await http.request(endpoint, {
            method: 'POST',
            form
        });

        const uploaded = normalizeSubmissionFile(
            response,
            expected,
            true
        );

        let verified;

        try {
            verified = await readSubmissionFileChecksum(expected);
        } catch (cause) {
            const error = new OjsAdapterError(
                'ojs_submission_file_verification_failed'
            );

            error.outcomeUnknown = true;
            error.cause = cause;
            throw error;
        }

        if (
            verified.remoteSubmissionFileId !==
                uploaded.remoteSubmissionFileId ||
            verified.remoteStorageFileId !==
                uploaded.remoteStorageFileId
        ) {
            const error = new OjsAdapterError(
                'ojs_submission_file_identity_mismatch'
            );

            error.outcomeUnknown = true;
            throw error;
        }

        return Object.freeze({
            ...uploaded,
            verified: true
        });
    }


    function galleyRequire(condition, code, unknown = false) {
        if (!condition) {
            const error = new OjsAdapterError(code);
            error.outcomeUnknown = unknown;
            throw error;
        }
    }

    function validGalleyId(value) {
        return (
            typeof value === 'string' &&
            /^[1-9][0-9]*$/.test(value) &&
            Number.isSafeInteger(Number(value))
        );
    }

    function galleyPath(input, requireGalley = false) {
        galleyRequire(
            typeof input.integrationIdentifier === 'string' &&
            /^[A-Za-z0-9._:-]{1,128}$/.test(
                input.integrationIdentifier
            ),
            'ojs_invalid_galley_identifier'
        );

        const base = metadataPath(
            input.remoteSubmissionId,
            input.remotePublicationId
        ) + '/ar-galleys';

        if (!requireGalley) return base;

        galleyRequire(
            validGalleyId(input.remoteGalleyId),
            'ojs_invalid_galley_identity'
        );

        return base + '/' + input.remoteGalleyId;
    }

    async function createGalley({
        integrationIdentifier,
        remoteSubmissionId,
        remotePublicationId,
        label = 'PDF'
    } = {}) {
        const expected = {
            integrationIdentifier,
            remoteSubmissionId,
            remotePublicationId
        };

        const endpoint = galleyPath(expected);

        galleyRequire(
            typeof label === 'string' &&
            label.trim().length > 0 &&
            label.length <= 100,
            'ojs_invalid_galley_label'
        );

        const capabilities = await discoverCapabilities();

        galleyRequire(
            capabilities.galleyOperationsReady,
            'ojs_galley_operations_unavailable'
        );

        const { status, data } = await http.request(
            endpoint,
            {
                method: 'POST',
                json: {
                    ar_identifier: integrationIdentifier,
                    label: label.trim()
                }
            }
        );

        galleyRequire(
            [200, 201].includes(status) &&
            data &&
            data.ar_identifier === integrationIdentifier &&
            data.publication_id === Number(remotePublicationId) &&
            Number.isSafeInteger(data.galley_id) &&
            data.galley_id > 0 &&
            data.created === (status === 201),
            'ojs_invalid_galley_creation_evidence',
            true
        );

        return Object.freeze({
            ...expected,
            remoteGalleyId: String(data.galley_id),
            created: data.created,
            recovered: !data.created
        });
    }

    function normalizeGalleyEvidence(
        response,
        expected,
        mutating
    ) {
        const { status, data } = response;

        const validId = value =>
            Number.isSafeInteger(value) && value > 0;

        galleyRequire(
            (mutating ? [200, 201] : [200]).includes(status) &&
            data &&
            data.ar_identifier === expected.integrationIdentifier &&
            data.publication_id ===
                Number(expected.remotePublicationId) &&
            data.galley_id === Number(expected.remoteGalleyId) &&
            validId(data.submission_file_id) &&
            validId(data.file_id) &&
            data.sha256 === expected.sha256 &&
            data.bytes === expected.bytes &&
            (
                !mutating ||
                data.created === (status === 201)
            ),
            'ojs_invalid_galley_file_evidence',
            mutating
        );

        return Object.freeze({
            ...expected,
            remoteGalleyFileId: String(data.submission_file_id),
            remoteStorageFileId: String(data.file_id),
            created: mutating && data.created === true,
            recovered: status === 200
        });
    }

    async function readGalleyChecksum({
        integrationIdentifier,
        remoteSubmissionId,
        remotePublicationId,
        remoteGalleyId,
        sha256,
        bytes
    } = {}) {
        const expected = {
            integrationIdentifier,
            remoteSubmissionId,
            remotePublicationId,
            remoteGalleyId,
            sha256,
            bytes
        };

        const endpoint = galleyPath(expected, true);

        validatePackageEvidence(sha256, bytes);

        galleyRequire(
            bytes <= 32 * 1024 * 1024,
            'ojs_galley_package_too_large'
        );

        const response = await http.request(
            endpoint + '/checksum'
        );

        return Object.freeze({
            ...normalizeGalleyEvidence(
                response, expected, false
            ),
            verified: true
        });
    }

    async function attachGalleyPdf({
        integrationIdentifier,
        remoteSubmissionId,
        remotePublicationId,
        remoteGalleyId,
        sha256,
        bytes,
        pdf,
        genreId
    } = {}) {
        const expected = {
            integrationIdentifier,
            remoteSubmissionId,
            remotePublicationId,
            remoteGalleyId,
            sha256,
            bytes
        };

        const endpoint = galleyPath(expected, true);

        validatePackageEvidence(sha256, bytes);

        galleyRequire(
            bytes <= 32 * 1024 * 1024,
            'ojs_galley_package_too_large'
        );

        galleyRequire(
            pdf instanceof Uint8Array &&
            pdf.byteLength === bytes,
            'ojs_galley_local_size_mismatch'
        );

        const packageData = Buffer.from(pdf);

        galleyRequire(
            packageData.subarray(0, 5)
                .equals(Buffer.from('%PDF-')),
            'ojs_galley_invalid_pdf'
        );

        galleyRequire(
            createHash('sha256')
                .update(packageData)
                .digest('hex') === sha256,
            'ojs_galley_local_checksum_mismatch'
        );

        galleyRequire(
            genreId === undefined ||
            (
                Number.isSafeInteger(genreId) &&
                genreId > 0
            ),
            'ojs_invalid_galley_genre'
        );

        const capabilities = await discoverCapabilities();

        galleyRequire(
            capabilities.galleyOperationsReady,
            'ojs_galley_operations_unavailable'
        );

        const form = new FormData();

        form.set('ar_identifier', integrationIdentifier);
        form.set('sha256', sha256);

        if (genreId !== undefined) {
            form.set('genre_id', String(genreId));
        }

        form.set(
            'file',
            new Blob(
                [packageData],
                { type: 'application/pdf' }
            ),
            'AR-publication-package.pdf'
        );

        const uploaded = normalizeGalleyEvidence(
            await http.request(
                endpoint + '/attachment',
                { method: 'POST', form }
            ),
            expected,
            true
        );

        let verified;

        try {
            verified = await readGalleyChecksum(expected);
        } catch (cause) {
            const error = new OjsAdapterError(
                'ojs_galley_verification_failed'
            );

            error.outcomeUnknown = true;
            error.cause = cause;
            throw error;
        }

        galleyRequire(
            verified.remoteGalleyFileId ===
                uploaded.remoteGalleyFileId &&
            verified.remoteStorageFileId ===
                uploaded.remoteStorageFileId,
            'ojs_galley_file_identity_mismatch',
            true
        );

        return Object.freeze({
            ...uploaded,
            verified: true
        });
    }


    function editorialRequire(condition, code, unknown = false) {
        if (!condition) {
            const error = new OjsAdapterError(code);
            error.outcomeUnknown = unknown;
            throw error;
        }
    }

    function editorialPath(input) {
        metadataPath(
            input.remoteSubmissionId,
            input.remotePublicationId
        );

        return 'api/v1/submissions/' +
            input.remoteSubmissionId;
    }


    async function promoteEditorialFile(input, transition) {
        const endpoint = editorialPath(input);

        const validId = value =>
            typeof value === 'string' &&
            /^[1-9]\d*$/.test(value) &&
            Number.isSafeInteger(Number(value));

        editorialRequire(
            validId(input.remoteSubmissionFileId) &&
            validId(input.remoteStorageFileId),
            'ojs_invalid_promotion_file_identity'
        );

        const before = await readEditorialState(input);

        editorialRequire(
            before.submitted &&
            before.status === 1 &&
            transition.allowedStages.includes(before.stageId),
            'ojs_invalid_file_promotion_stage'
        );

        const original =
            await readSubmissionFileChecksum(input);

        editorialRequire(
            original.verified === true &&
            String(original.remoteStorageFileId) ===
                input.remoteStorageFileId &&
            String(original.remoteSubmissionFileId) ===
                input.originalSubmissionFileId &&
            original.sha256 === input.sha256 &&
            original.bytes === input.bytes,
            'ojs_promotion_original_mismatch'
        );

        async function listFiles(fileStage, stageId) {
            const { status, data } = await http.request(
                endpoint + '/files',
                {
                    query: {
                        stageId: String(stageId),
                        fileStages: String(fileStage),
                        count: '100'
                    }
                }
            );

            const items = Array.isArray(data)
                ? data
                : data?.items;

            editorialRequire(
                status === 200 &&
                Array.isArray(items) &&
                items.length < 100 &&
                (
                    Array.isArray(data) ||
                    data.itemsMax === undefined ||
                    Number(data.itemsMax) <= items.length
                ),
                'ojs_incomplete_promotion_inventory'
            );

            return items.filter(
                file => Number(file.fileStage) === fileStage
            );
        }

        function findDestination(items) {
            const matching = items.filter(
                file => String(file.fileId) ===
                    input.remoteStorageFileId
            );

            editorialRequire(
                matching.length <= 1,
                'ojs_duplicate_promoted_file'
            );

            if (!matching.length) {
                return null;
            }

            const file = matching[0];

            editorialRequire(
                validId(String(file.id)) &&
                String(file.submissionId) ===
                    input.remoteSubmissionId,
                'ojs_promoted_file_identity_mismatch'
            );

            return file;
        }

        function result(file, recovered) {
            return Object.freeze({
                remoteSubmissionId:
                    input.remoteSubmissionId,
                remotePublicationId:
                    input.remotePublicationId,
                remoteSubmissionFileId:
                    String(file.id),
                remoteStorageFileId:
                    input.remoteStorageFileId,
                fileStage: transition.destination,
                sha256: input.sha256,
                bytes: input.bytes,
                verified: true,
                recovered
            });
        }

        const existing = findDestination(
            await listFiles(
                transition.destination,
                before.stageId
            )
        );

        if (existing) {
            return result(existing, true);
        }

        editorialRequire(
            before.stageId === transition.workflowStage,
            'ojs_missing_file_after_editorial_transition'
        );

        const sources = await listFiles(
            transition.source,
            before.stageId
        );

        const source = sources.filter(
            file =>
                String(file.id) ===
                    input.remoteSubmissionFileId &&
                String(file.fileId) ===
                    input.remoteStorageFileId &&
                String(file.submissionId) ===
                    input.remoteSubmissionId
        );

        editorialRequire(
            source.length === 1,
            'ojs_promotion_source_not_verified'
        );

        const form = new URLSearchParams({
            stageId: String(transition.workflowStage),
            toFileStage: String(transition.destination)
        });

        const response = await http.request(
            endpoint + '/files/' +
                input.remoteSubmissionFileId + '/copy',
            {
                method: 'PUT',
                query: {
                    stageId:
                        String(transition.workflowStage)
                },
                form
            }
        );

        editorialRequire(
            response.status === 200 &&
            validId(String(response.data?.id)) &&
            String(response.data?.fileId) ===
                input.remoteStorageFileId &&
            Number(response.data?.fileStage) ===
                transition.destination,
            'ojs_invalid_promotion_response',
            true
        );

        try {
            const after = await readEditorialState(input);

            editorialRequire(
                after.stageId === before.stageId &&
                after.status === 1 &&
                after.submitted,
                'ojs_editorial_state_changed_during_promotion',
                true
            );

            const promoted = findDestination(
                await listFiles(
                    transition.destination,
                    after.stageId
                )
            );

            editorialRequire(
                promoted &&
                String(promoted.id) ===
                    String(response.data.id),
                'ojs_promoted_file_not_verified',
                true
            );

            const proof =
                await readSubmissionFileChecksum(input);

            editorialRequire(
                proof.verified === true &&
                proof.sha256 === input.sha256 &&
                proof.bytes === input.bytes &&
                String(proof.remoteStorageFileId) ===
                    input.remoteStorageFileId &&
                String(proof.remoteSubmissionFileId) ===
                    input.originalSubmissionFileId,
                'ojs_original_changed_during_promotion',
                true
            );

            return result(promoted, false);

        } catch (cause) {
            const error = new OjsAdapterError(
                'ojs_promotion_readback_failed'
            );

            error.outcomeUnknown = true;
            error.cause = cause;

            throw error;
        }
    }

    async function promoteToCopyediting(input) {
        editorialRequire(
            input &&
            input.remoteSubmissionFileId ===
                input.originalSubmissionFileId,
            'ojs_invalid_copyediting_source'
        );

        return promoteEditorialFile(input, {
            source: 2,
            destination: 6,
            workflowStage: 1,
            allowedStages: [1, 4, 5]
        });
    }

    async function promoteToProduction(input) {
        return promoteEditorialFile(input, {
            source: 6,
            destination: 11,
            workflowStage: 4,
            allowedStages: [4, 5]
        });
    }

    async function readEditorialState(input) {
        const endpoint = editorialPath(input);

        const { status, data } =
            await http.request(endpoint);

        editorialRequire(
            status === 200 &&
            data &&
            String(data.id) ===
                input.remoteSubmissionId &&
            String(data.currentPublicationId) ===
                input.remotePublicationId,
            'ojs_editorial_identity_mismatch'
        );

        editorialRequire(
            Number.isInteger(data.stageId) &&
            [1, 3, 4, 5].includes(data.stageId) &&
            Number.isInteger(data.status),
            'ojs_invalid_editorial_state'
        );

        editorialRequire(
            Object.hasOwn(data, 'submissionProgress') &&
            Object.hasOwn(data, 'dateSubmitted'),
            'ojs_incomplete_editorial_state'
        );

        const submitted =
            (
                data.submissionProgress === '' ||
                data.submissionProgress === null ||
                data.submissionProgress === 0
            ) &&
            typeof data.dateSubmitted === 'string' &&
            Number.isFinite(
                Date.parse(data.dateSubmitted)
            );

        return Object.freeze({
            remoteSubmissionId:
                input.remoteSubmissionId,
            remotePublicationId:
                input.remotePublicationId,
            stageId: data.stageId,
            status: data.status,
            submitted,
            dateSubmitted: data.dateSubmitted
        });
    }

    async function submitSubmission(input) {
        const endpoint = editorialPath(input);

        const before = await readEditorialState(input);

        editorialRequire(
            before.status === 1,
            'ojs_submission_not_queued'
        );

        if (before.submitted) {
            return Object.freeze({
                ...before,
                verified: true,
                recovered: true
            });
        }

        editorialRequire(
            before.stageId === 1,
            'ojs_invalid_submission_stage'
        );

        await http.request(
            endpoint + '/submit',
            { method: 'PUT' }
        );

        let after;

        try {
            after = await readEditorialState(input);
        } catch (cause) {
            const error = new OjsAdapterError(
                'ojs_submission_readback_failed'
            );
            error.outcomeUnknown = true;
            error.cause = cause;
            throw error;
        }

        editorialRequire(
            after.submitted &&
            after.status === 1 &&
            after.stageId === 1,
            'ojs_submission_not_verified',
            true
        );

        return Object.freeze({
            ...after,
            verified: true,
            recovered: false
        });
    }

    async function readEditorialDecisions(input) {
        const endpoint = editorialPath(input);

        const { status, data } =
            await http.request(
                endpoint + '/decisions'
            );

        const items = Array.isArray(data)
            ? data
            : data?.items;

        editorialRequire(
            status === 200 &&
            Array.isArray(items),
            'ojs_invalid_decision_history'
        );

        const ids = new Set();

        const decisions = items.map(item => {
            editorialRequire(
                item &&
                Number.isSafeInteger(item.id) &&
                item.id > 0 &&
                !ids.has(item.id) &&
                Number.isInteger(item.decision) &&
                String(item.submissionId) ===
                    input.remoteSubmissionId,
                'ojs_invalid_editorial_decision'
            );

            ids.add(item.id);

            return Object.freeze({
                id: item.id,
                decision: item.decision
            });
        });

        return Object.freeze(decisions);
    }

    async function advanceEditorialDecision(
        input,
        decision,
        fromStage,
        toStage
    ) {
        const endpoint = editorialPath(input);

        const before = await readEditorialState(input);
        const history = await readEditorialDecisions(input);

        editorialRequire(
            before.submitted &&
            before.status === 1,
            'ojs_submission_not_ready_for_decision'
        );

        const matches = history.filter(
            item => item.decision === decision
        );

        editorialRequire(
            matches.length <= 1,
            'ojs_duplicate_editorial_decision'
        );

        if (matches.length === 1) {
            editorialRequire(
                before.stageId >= toStage,
                'ojs_editorial_history_conflict'
            );

            return Object.freeze({
                ...before,
                decision,
                decisionId: matches[0].id,
                verified: true,
                recovered: true
            });
        }

        editorialRequire(
            before.stageId === fromStage,
            'ojs_unexpected_editorial_stage'
        );

        await http.request(
            endpoint + '/decisions',
            {
                method: 'POST',
                json: { decision }
            }
        );

        let after;
        let saved;

        try {
            after = await readEditorialState(input);

            saved = (
                await readEditorialDecisions(input)
            ).filter(
                item => item.decision === decision
            );
        } catch (cause) {
            const error = new OjsAdapterError(
                'ojs_editorial_readback_failed'
            );

            error.outcomeUnknown = true;
            error.cause = cause;
            throw error;
        }

        editorialRequire(
            after.submitted &&
            after.status === 1 &&
            after.stageId === toStage &&
            saved.length === 1 &&
            !history.some(
                item => item.id === saved[0].id
            ),
            'ojs_editorial_decision_not_verified',
            true
        );

        return Object.freeze({
            ...after,
            decision,
            decisionId: saved[0].id,
            verified: true,
            recovered: false
        });
    }

    async function acceptExternalReview(input) {
        return advanceEditorialDecision(
            input, 17, 1, 4
        );
    }

    async function sendToProduction(input) {
        const history = await readEditorialDecisions(input);

        editorialRequire(
            history.filter(
                item => item.decision === 17
            ).length === 1,
            'ojs_external_review_acceptance_missing'
        );

        return advanceEditorialDecision(
            input, 7, 4, 5
        );
    }


    async function readIssue(remoteIssueId) {
        editorialRequire(
            validGalleyId(remoteIssueId),
            'ojs_invalid_issue_identity'
        );

        const { status, data } = await http.request(
            'api/v1/issues/' + remoteIssueId
        );

        editorialRequire(
            status === 200 &&
            data &&
            String(data.id) === remoteIssueId &&
            typeof data.published === 'boolean',
            'ojs_invalid_issue_evidence'
        );

        return Object.freeze({
            remoteIssueId,
            published: data.published,
            datePublished: data.datePublished ?? null
        });
    }

    async function readPublicationState(input) {
        const endpoint = metadataPath(
            input.remoteSubmissionId,
            input.remotePublicationId
        );

        const { status, data } =
            await http.request(endpoint);

        editorialRequire(
            status === 200 &&
            data &&
            String(data.id) ===
                input.remotePublicationId &&
            String(data.submissionId) ===
                input.remoteSubmissionId,
            'ojs_publication_identity_mismatch'
        );

        editorialRequire(
            Number.isInteger(data.status) &&
            Array.isArray(data.galleys) &&
            Array.isArray(data.authors),
            'ojs_invalid_publication_state'
        );

        const issueId = data.issueId == null
            ? null
            : String(data.issueId);

        editorialRequire(
            issueId === null ||
            validGalleyId(issueId),
            'ojs_invalid_publication_issue'
        );

        const galleys = data.galleys.map(galley => {
            editorialRequire(
                validGalleyId(String(galley.id)) &&
                String(galley.publicationId) ===
                    input.remotePublicationId,
                'ojs_publication_galley_conflict'
            );

            return Object.freeze({
                remoteGalleyId: String(galley.id),
                remoteGalleyFileId:
                    String(galley.submissionFileId)
            });
        });

        return Object.freeze({
            remoteSubmissionId:
                input.remoteSubmissionId,
            remotePublicationId:
                input.remotePublicationId,
            remoteIssueId: issueId,
            status: data.status,
            datePublished: data.datePublished ?? null,
            publicationUrl: data.urlPublished ?? null,
            authorCount: data.authors.length,
            galleys: Object.freeze(galleys)
        });
    }

    async function assignIssue(input) {
        const issue = await readIssue(
            input.remoteIssueId
        );

        const before =
            await readPublicationState(input);

        if (
            before.remoteIssueId ===
                input.remoteIssueId
        ) {
            return Object.freeze({
                ...before,
                issuePublished: issue.published,
                verified: true,
                recovered: true
            });
        }

        editorialRequire(
            before.remoteIssueId === null &&
            before.status === 1,
            'ojs_existing_issue_assignment_conflict'
        );

        const editorial =
            await readEditorialState(input);

        editorialRequire(
            editorial.submitted &&
            editorial.stageId === 5 &&
            editorial.status === 1,
            'ojs_issue_assignment_not_ready'
        );

        await http.request(
            metadataPath(
                input.remoteSubmissionId,
                input.remotePublicationId
            ),
            {
                method: 'PUT',
                json: {
                    issueId: Number(
                        input.remoteIssueId
                    )
                }
            }
        );

        let after;

        try {
            after = await readPublicationState(input);
        } catch (cause) {
            const error = new OjsAdapterError(
                'ojs_issue_assignment_readback_failed'
            );

            error.outcomeUnknown = true;
            error.cause = cause;
            throw error;
        }

        editorialRequire(
            after.remoteIssueId ===
                input.remoteIssueId &&
            after.status === 1,
            'ojs_issue_assignment_not_verified',
            true
        );

        return Object.freeze({
            ...after,
            issuePublished: issue.published,
            verified: true,
            recovered: false
        });
    }

    async function verifyPublication(input) {
        const publication =
            await readPublicationState(input);

        editorialRequire(
            publication.remoteIssueId ===
                input.remoteIssueId,
            'ojs_publication_issue_mismatch'
        );

        const issue = await readIssue(
            input.remoteIssueId
        );

        const matches = publication.galleys.filter(
            galley =>
                galley.remoteGalleyId ===
                    input.remoteGalleyId &&
                galley.remoteGalleyFileId ===
                    input.remoteGalleyFileId
        );

        editorialRequire(
            matches.length === 1,
            'ojs_publication_galley_mismatch'
        );

        const checksum =
            await readGalleyChecksum(input);

        editorialRequire(
            checksum.verified === true &&
            checksum.remoteGalleyFileId ===
                input.remoteGalleyFileId,
            'ojs_publication_checksum_mismatch'
        );

        if (publication.status !== 3) {
            return Object.freeze({
                ...publication,
                published: false,
                verified: false,
                issuePublished: issue.published
            });
        }

        editorialRequire(
            issue.published &&
            publication.authorCount > 0 &&
            typeof publication.datePublished ===
                'string' &&
            Number.isFinite(
                Date.parse(publication.datePublished)
            ) &&
            Date.parse(publication.datePublished)
                <= Date.now(),
            'ojs_invalid_published_state'
        );

        let url;

        try {
            url = new URL(
                publication.publicationUrl
            );
        } catch {
            throw new OjsAdapterError(
                'ojs_invalid_publication_url'
            );
        }

        editorialRequire(
            url.protocol === 'https:' &&
            !url.username &&
            !url.password,
            'ojs_invalid_publication_url'
        );

        return Object.freeze({
            ...publication,
            ...checksum,
            remoteIssueId: input.remoteIssueId,
            issuePublished: issue.published,
            publishedAt: publication.datePublished,
            publicationUrl: url.href,
            published: true,
            verified: true
        });
    }

    async function publishPublication(input) {
        const before = await verifyPublication(input);

        if (before.published) {
            return Object.freeze({
                ...before,
                recovered: true
            });
        }

        editorialRequire(
            before.authorCount > 0,
            'ojs_publication_authors_missing'
        );

        editorialRequire(
            input.publishMode === 'continuous' ||
            input.publishMode === 'issue',
            'ojs_invalid_publish_mode'
        );

        editorialRequire(
            input.publishMode !== 'continuous' ||
            before.issuePublished,
            'ojs_continuous_issue_not_published'
        );

        // OJS status 5 denotes scheduled publication.
        // Never repeat publication merely because the
        // assigned issue has not yet been released.
        if (before.status === 5) {
            return Object.freeze({
                ...before,
                scheduled: true,
                recovered: true
            });
        }

        editorialRequire(
            before.status === 1,
            'ojs_publication_not_ready'
        );

        const editorial =
            await readEditorialState(input);

        editorialRequire(
            editorial.submitted &&
            editorial.stageId === 5 &&
            editorial.status === 1,
            'ojs_publication_not_in_production'
        );

        await http.request(
            metadataPath(
                input.remoteSubmissionId,
                input.remotePublicationId
            ) + '/publish',
            { method: 'PUT' }
        );

        let after;

        try {
            after = await verifyPublication(input);
        } catch (cause) {
            const error = new OjsAdapterError(
                'ojs_publication_readback_failed'
            );

            error.outcomeUnknown = true;
            error.cause = cause;
            throw error;
        }

        editorialRequire(
            after.published ||
            (
                input.publishMode === 'issue' &&
                after.status === 5 &&
                !after.issuePublished
            ),
            'ojs_publication_not_confirmed',
            true
        );

        return Object.freeze({
            ...after,
            scheduled: !after.published,
            recovered: false
        });
    }

    async function discoverCapabilities() {
        const response = await http.request(
            'api/v1/submissions/ar-capabilities'
        );

        if (response.status !== 200) {
            throw new OjsAdapterError(
                'unexpected_capability_status'
            );
        }

        return validateOjsCapabilities(
            response.data
        );
    }

    async function discoverNativeConfiguration() {
        const response = await http.request(
            'api/v1/submissions/ar-capabilities'
        );

        if (response.status !== 200) {
            throw new OjsAdapterError(
                'unexpected_capability_status'
            );
        }

        const capabilities =
            validateOjsCapabilities(response.data);

        if (
            !capabilities.galleyOperationsReady ||
            !capabilities.submissionRecoveryReady ||
            !capabilities.submissionFileOperationsReady
        ) {
            throw new OjsAdapterError(
                'journal_publication_capabilities_incomplete'
            );
        }

        return validateNativeConfiguration(
            response.data.publication_configuration
        );
    }

    const contributorOperations =
        createContributorOperations({
            http,
            metadataPath,
            readPublicationState
        });

    return Object.freeze({
        ...contributorOperations,
        integrationType: 'ojs',
        discoverCapabilities,
        discoverNativeConfiguration,
        createSubmission,
        readMetadata,
        deliverMetadata,
        attachSubmissionFile,
        readSubmissionFileChecksum,
        createGalley,
        attachGalleyPdf,
        readGalleyChecksum,
        readEditorialState,
        readEditorialDecisions,
        submitSubmission,
        acceptExternalReview,
        sendToProduction,
        promoteToCopyediting,
        promoteToProduction,
        readIssue,
        readPublicationState,
        assignIssue,
        verifyPublication,
        publishPublication
    });
}
