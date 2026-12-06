import { createHash } from 'node:crypto';

import {
    decodePublicationConfiguration,
    encodePublicationConfiguration
} from './configuration-repository.js';

import {
    buildNativeContributor
} from './native-contributor.js';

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
        'metadata_snapshot_identifier_invalid'
    );

    return Number(value);
}

function validHash(value) {
    return (
        typeof value === 'string' &&
        /^[a-f0-9]{64}$/.test(value)
    );
}

function validText(value) {
    return (
        typeof value === 'string' &&
        value.trim().length > 0 &&
        !value.includes('\0')
    );
}

export function normalizeMetadataSnapshot(input) {
    require(
        input &&
        typeof input === 'object' &&
        !Array.isArray(input) &&
        input.metadataVersion === 1,
        'metadata_snapshot_version_invalid'
    );

    require(
        validHash(input.packageSha256) &&
        validHash(input.configurationSha256),
        'metadata_snapshot_binding_invalid'
    );

    const metadata = input.metadata;

    require(
        metadata &&
        validText(metadata.title) &&
        validText(metadata.abstract) &&
        Array.isArray(metadata.keywords) &&
        metadata.keywords.every(validText) &&
        new Set(metadata.keywords).size ===
            metadata.keywords.length,
        'metadata_snapshot_content_invalid'
    );

    require(
        ['acceptable', 'unacceptable'].includes(
            metadata.reviewOutcome
        ),
        'metadata_snapshot_outcome_invalid'
    );

    require(
        Array.isArray(input.contributors) &&
        input.contributors.length > 0,
        'metadata_snapshot_contributors_invalid'
    );

    const contributors = input.contributors.map(
        contributor => buildNativeContributor({
            primaryAuthorName:
                contributor.preferredPublicName,
            correspondenceEmail:
                contributor.email,
            givenName:
                contributor.givenName,
            familyName:
                contributor.familyName
        })[0]
    );

    return Object.freeze({
        metadataVersion: 1,
        jobId: positiveId(input.jobId),
        packageSha256: input.packageSha256,
        configurationSha256:
            input.configurationSha256,

        metadata: Object.freeze({
            title: metadata.title,
            abstract: metadata.abstract,
            keywords: Object.freeze([
                ...metadata.keywords
            ]),
            sectionId: positiveId(
                metadata.sectionId
            ),
            reviewOutcome:
                metadata.reviewOutcome
        }),

        contributors: Object.freeze(
            contributors
        )
    });
}

export function encodeMetadataSnapshot(input) {
    const snapshot =
        normalizeMetadataSnapshot(input);

    const json = JSON.stringify(snapshot);

    require(
        Buffer.byteLength(json, 'utf8') <=
            2 * 1024 * 1024,
        'metadata_snapshot_size_exceeded'
    );

    return Object.freeze({
        snapshot,
        json,
        sha256: createHash('sha256')
            .update(json, 'utf8')
            .digest('hex')
    });
}

export function decodeMetadataSnapshot(row) {
    require(
        row &&
        Number(row.metadata_version) === 1,
        'stored_metadata_version_invalid'
    );

    let parsed;

    try {
        parsed =
            typeof row.metadata_json === 'string'
                ? JSON.parse(row.metadata_json)
                : row.metadata_json;
    } catch {
        throw new Error(
            'stored_metadata_json_invalid'
        );
    }

    const encoded =
        encodeMetadataSnapshot(parsed);

    require(
        encoded.sha256 === row.metadata_sha256,
        'stored_metadata_checksum_mismatch'
    );

    return encoded.snapshot;
}

export function verifyMetadataBinding({
    snapshot,
    job,
    configuration
}) {
    require(
        snapshot.jobId === positiveId(job.id) &&
        snapshot.packageSha256 ===
            job.package_sha256,
        'metadata_snapshot_job_mismatch'
    );

    require(
        snapshot.configurationSha256 ===
            encodePublicationConfiguration(
                configuration
            ).sha256,
        'metadata_snapshot_configuration_mismatch'
    );

    require(
        snapshot.metadata.sectionId ===
            configuration.sectionId &&
        snapshot.metadata.reviewOutcome ===
            configuration.reviewOutcome,
        'metadata_snapshot_classification_mismatch'
    );

    return snapshot;
}

export function createMetadataRepository({
    db,
    publicationRepository
} = {}) {
    require(
        typeof db?.execute === 'function' &&
        typeof publicationRepository?.withTransaction
            === 'function',
        'metadata_repository_dependencies_invalid'
    );

    async function read(jobId) {
        const id = positiveId(jobId);

        const [rows] = await db.execute(`
            SELECT
                metadata_version,
                metadata_sha256,
                metadata_json
            FROM publication_job_metadata
            WHERE publication_job_id = ?
        `, [id]);

        require(
            rows.length <= 1,
            'duplicate_metadata_snapshot'
        );

        if (rows.length === 0) {
            return null;
        }

        const snapshot =
            decodeMetadataSnapshot(rows[0]);

        require(
            snapshot.jobId === id,
            'metadata_snapshot_job_mismatch'
        );

        return snapshot;
    }

    async function freeze(jobId, input) {
        const id = positiveId(jobId);

        const encoded =
            encodeMetadataSnapshot(input);

        require(
            encoded.snapshot.jobId === id,
            'metadata_snapshot_job_mismatch'
        );

        return publicationRepository.withTransaction(
            async connection => {
                // Consistent lock order:
                // job -> configuration -> metadata.
                const [jobs] =
                    await connection.execute(`
                        SELECT
                            id,
                            journal_id,
                            integration_type,
                            status,
                            milestone,
                            package_sha256,
                            remote_issue_id
                        FROM publication_jobs
                        WHERE id = ?
                        FOR UPDATE
                    `, [id]);

                require(
                    jobs.length === 1,
                    'metadata_snapshot_job_not_found'
                );

                const job = jobs[0];

                const [configurations] =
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
                    configurations.length === 1,
                    'metadata_snapshot_configuration_missing'
                );

                const configuration =
                    decodePublicationConfiguration(
                        configurations[0]
                    );

                require(
                    String(job.journal_id) ===
                        String(configuration.journalId) &&
                    job.integration_type ===
                        configuration.integrationType &&
                    (
                        job.remote_issue_id == null ||
                        String(job.remote_issue_id) ===
                            configuration.remoteIssueId
                    ),
                    'metadata_snapshot_configuration_mismatch'
                );

                verifyMetadataBinding({
                    snapshot: encoded.snapshot,
                    job,
                    configuration
                });

                const [rows] =
                    await connection.execute(`
                        SELECT
                            metadata_version,
                            metadata_sha256,
                            metadata_json
                        FROM publication_job_metadata
                        WHERE publication_job_id = ?
                        FOR UPDATE
                    `, [id]);

                require(
                    rows.length <= 1,
                    'duplicate_metadata_snapshot'
                );

                if (rows.length === 1) {
                    const existing =
                        decodeMetadataSnapshot(rows[0]);

                    verifyMetadataBinding({
                        snapshot: existing,
                        job,
                        configuration
                    });

                    require(
                        rows[0].metadata_sha256 ===
                            encoded.sha256,
                        'metadata_snapshot_conflict'
                    );

                    return Object.freeze({
                        created: false,
                        snapshot: existing
                    });
                }

                require(
                    ['queued', 'retry_pending'].includes(
                        job.status
                    ) &&
                    job.milestone ===
                        'package_prepared' &&
                    job.remote_issue_id == null,
                    'metadata_snapshot_job_already_progressed'
                );

                const [result] =
                    await connection.execute(`
                        INSERT INTO
                            publication_job_metadata (
                                publication_job_id,
                                metadata_version,
                                metadata_sha256,
                                metadata_json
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
                    'metadata_snapshot_insert_failed'
                );

                return Object.freeze({
                    created: true,
                    snapshot: encoded.snapshot
                });
            }
        );
    }

    return Object.freeze({ read, freeze });
}
