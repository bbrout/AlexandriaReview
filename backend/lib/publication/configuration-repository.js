import { createHash } from 'node:crypto';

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
        'invalid_configuration_identifier'
    );

    return Number(value);
}

export function normalizePublicationConfiguration(input) {
    require(
        input &&
        typeof input === 'object' &&
        !Array.isArray(input),
        'publication_configuration_required'
    );

    require(
        input.configurationVersion === 1,
        'publication_configuration_version_invalid'
    );

    require(
        input.integrationType === 'ojs',
        'publication_configuration_integration_invalid'
    );

    let url;

    try {
        url = new URL(input.baseUrl);
    } catch {
        throw new Error(
            'publication_configuration_url_invalid'
        );
    }

    require(
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash,
        'publication_configuration_url_insecure'
    );

    require(
        ['continuous', 'issue'].includes(
            input.publishMode
        ),
        'publication_configuration_mode_invalid'
    );

    require(
        ['acceptable', 'unacceptable'].includes(
            input.reviewOutcome
        ),
        'publication_configuration_outcome_invalid'
    );

    require(
        typeof input.locale === 'string' &&
        /^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/
            .test(input.locale),
        'publication_configuration_locale_invalid'
    );

    require(
        typeof input.galleyLabel === 'string' &&
        input.galleyLabel.trim().length > 0 &&
        input.galleyLabel.length <= 50,
        'publication_configuration_label_invalid'
    );

    const acceptableSectionId =
        positiveId(input.acceptableSectionId);

    const unacceptableSectionId =
        positiveId(input.unacceptableSectionId);

    require(
        acceptableSectionId !== unacceptableSectionId,
        'publication_configuration_sections_conflict'
    );

    const sectionId = positiveId(input.sectionId);

    require(
        sectionId === (
            input.reviewOutcome === 'acceptable'
                ? acceptableSectionId
                : unacceptableSectionId
        ),
        'publication_configuration_classification_conflict'
    );

    // Explicit whitelist. Never persist API credentials,
    // wallet keys, adapter objects or arbitrary input.
    return Object.freeze({
        configurationVersion: 1,
        integrationType: 'ojs',
        journalId: positiveId(input.journalId),
        contextId: positiveId(input.contextId),
        baseUrl: url.href.replace(/\/+$/, ''),
        locale: input.locale,
        userGroupId: positiveId(input.userGroupId),
        genreId: positiveId(input.genreId),
        acceptableSectionId,
        unacceptableSectionId,
        reviewOutcome: input.reviewOutcome,
        sectionId,
        remoteIssueId: String(
            positiveId(input.remoteIssueId)
        ),
        publishMode: input.publishMode,
        galleyLabel: input.galleyLabel.trim()
    });
}

export function encodePublicationConfiguration(input) {
    const configuration =
        normalizePublicationConfiguration(input);

    const json = JSON.stringify(configuration);

    const sha256 = createHash('sha256')
        .update(json, 'utf8')
        .digest('hex');

    return Object.freeze({
        configuration,
        json,
        sha256
    });
}

export function decodePublicationConfiguration(row) {
    require(
        row &&
        Number(row.configuration_version) === 1,
        'stored_configuration_version_invalid'
    );

    let parsed;

    try {
        parsed =
            typeof row.configuration_json === 'string'
                ? JSON.parse(row.configuration_json)
                : row.configuration_json;
    } catch {
        throw new Error(
            'stored_configuration_json_invalid'
        );
    }

    const encoded =
        encodePublicationConfiguration(parsed);

    require(
        encoded.sha256 === row.configuration_sha256,
        'stored_configuration_checksum_mismatch'
    );

    return encoded.configuration;
}

export function createConfigurationRepository({
    db,
    publicationRepository
} = {}) {
    require(
        typeof db?.execute === 'function' &&
        typeof publicationRepository?.withTransaction
            === 'function',
        'configuration_repository_dependencies_invalid'
    );

    async function read(jobId) {
        const id = positiveId(jobId);

        const [rows] = await db.execute(`
            SELECT
                configuration_version,
                configuration_sha256,
                configuration_json
            FROM publication_job_configuration
            WHERE publication_job_id = ?
        `, [id]);

        require(
            rows.length <= 1,
            'duplicate_publication_configuration'
        );

        return rows.length === 0
            ? null
            : decodePublicationConfiguration(rows[0]);
    }

    async function freeze(jobId, input) {
        const id = positiveId(jobId);

        const encoded =
            encodePublicationConfiguration(input);

        return publicationRepository.withTransaction(
            async connection => {
                // This transaction locks only the job and
                // its configuration. It never subsequently
                // acquires contract or financial locks.
                const [jobs] = await connection.execute(`
                    SELECT
                        id,
                        journal_id,
                        integration_type,
                        status,
                        milestone,
                        remote_issue_id
                    FROM publication_jobs
                    WHERE id = ?
                    FOR UPDATE
                `, [id]);

                require(
                    jobs.length === 1,
                    'configuration_job_not_found'
                );

                const job = jobs[0];

                require(
                    String(job.id) === String(id) &&
                    String(job.journal_id) === String(
                        encoded.configuration.journalId
                    ) &&
                    job.integration_type ===
                        encoded.configuration.integrationType,
                    'configuration_job_identity_mismatch'
                );

                const [rows] =
                    await connection.execute(`
                        SELECT
                            configuration_version,
                            configuration_sha256,
                            configuration_json
                        FROM publication_job_configuration
                        WHERE publication_job_id = ?
                        FOR UPDATE
                    `, [id]);

                require(
                    rows.length <= 1,
                    'duplicate_publication_configuration'
                );

                if (rows.length === 1) {
                    const existing =
                        decodePublicationConfiguration(
                            rows[0]
                        );

                    require(
                        rows[0].configuration_sha256 ===
                            encoded.sha256,
                        'publication_configuration_conflict'
                    );

                    require(
                        job.remote_issue_id == null ||
                        String(job.remote_issue_id) ===
                            existing.remoteIssueId,
                        'publication_configuration_issue_conflict'
                    );

                    return Object.freeze({
                        created: false,
                        configuration: existing
                    });
                }

                require(
                    ['queued', 'retry_pending'].includes(
                        job.status
                    ) &&
                    job.milestone === 'package_prepared' &&
                    job.remote_issue_id == null,
                    'configuration_job_already_progressed'
                );

                const [result] =
                    await connection.execute(`
                        INSERT INTO
                            publication_job_configuration (
                                publication_job_id,
                                configuration_version,
                                configuration_sha256,
                                configuration_json
                            )
                        VALUES (?, ?, ?, ?)
                    `, [
                        id,
                        1,
                        encoded.sha256,
                        encoded.json
                    ]);

                require(
                    result.affectedRows === 1,
                    'publication_configuration_insert_failed'
                );

                return Object.freeze({
                    created: true,
                    configuration:
                        encoded.configuration
                });
            }
        );
    }

    return Object.freeze({ read, freeze });
}
