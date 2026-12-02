import {
    normalizeClearance,
    requireClearedCandidate,
    sameClearance
} from './security-clearance.js';

function require(condition, code) {
    if (!condition) {
        const error = new Error(code);
        error.code = code;
        throw error;
    }
}

export function createSecurityRepository(repository) {
    require(
        typeof repository?.withTransaction === 'function',
        'publication_repository_required'
    );

    async function ownedJob(connection, jobId, token) {
        require(
            typeof token === 'string' && token.length > 0,
            'publication_lock_required'
        );

        const [rows] = await connection.execute(
            `SELECT *
             FROM publication_jobs
             WHERE id = ?
               AND lock_token = ?
               AND lock_expires_at > UTC_TIMESTAMP()
               AND status = 'running'
             FOR UPDATE`,
            [jobId, token]
        );

        require(
            rows.length === 1,
            'publication_lock_lost'
        );

        const job = rows[0];
        const id = Number(job.id);
        const bytes = Number(job.package_bytes);

        require(
            Number.isSafeInteger(id) &&
            id > 0 &&
            String(id) === String(job.id) &&
            Number.isSafeInteger(bytes) &&
            bytes > 0 &&
            bytes <= 32 * 1024 * 1024 &&
            String(bytes) === String(job.package_bytes),
            'invalid_security_job_identity'
        );

        return {
            ...job,
            id,
            package_bytes: bytes
        };
    }

    async function readClearance(connection, jobId) {
        const [rows] = await connection.execute(
            `SELECT *
             FROM publication_security_clearances
             WHERE publication_job_id = ?
             FOR UPDATE`,
            [jobId]
        );

        require(
            rows.length <= 1,
            'duplicate_security_clearance'
        );

        return rows[0] || null;
    }

    async function recordClearance(jobId, token, prepared) {
        return repository.withTransaction(
            async connection => {
                const job = await ownedJob(
                    connection, jobId, token
                );

                require(
                    job.milestone === 'package_prepared',
                    'security_clearance_out_of_sequence'
                );

                const proposed = normalizeClearance(
                    job, prepared
                );

                const existing = await readClearance(
                    connection, jobId
                );

                if (existing) {
                    require(
                        sameClearance(existing, proposed),
                        'conflicting_security_clearance'
                    );

                    return {
                        created: false,
                        clearance: existing
                    };
                }

                const [insert] = await connection.execute(
                    `INSERT INTO publication_security_clearances (
                        publication_job_id,
                        original_sha256,
                        original_bytes,
                        candidate_sha256,
                        candidate_bytes,
                        candidate_storage_path,
                        policy_version,
                        pipeline_version,
                        status,
                        antivirus_status,
                        evidence_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        jobId,
                        proposed.original_sha256,
                        proposed.original_bytes,
                        proposed.candidate_sha256,
                        proposed.candidate_bytes,
                        proposed.candidate_storage_path,
                        proposed.policy_version,
                        proposed.pipeline_version,
                        proposed.status,
                        proposed.antivirus_status,
                        proposed.evidence_json
                    ]
                );

                require(
                    insert.affectedRows === 1,
                    'security_clearance_insert_failed'
                );

                const blocked =
                    proposed.status !== 'clean_cleared';

                if (blocked) {
                    const [update] =
                        await connection.execute(
                            `UPDATE publication_jobs
                             SET status = 'blocked',
                                 last_error_code = ?,
                                 last_error_message = ?,
                                 next_attempt_at = NULL,
                                 lock_token = NULL,
                                 lock_expires_at = NULL
                             WHERE id = ?
                               AND lock_token = ?
                               AND lock_expires_at >
                                   UTC_TIMESTAMP()
                               AND status = 'running'`,
                            [
                                proposed.status,
                                'Publication requires further review.',
                                jobId,
                                token
                            ]
                        );

                    require(
                        update.affectedRows === 1,
                        'security_suspension_failed'
                    );
                } else {
                    // Recheck the lease before committing.
                    await ownedJob(
                        connection, jobId, token
                    );
                }

                const [event] = await connection.execute(
                    `INSERT INTO publication_job_events (
                        publication_job_id,
                        event_type,
                        milestone,
                        attempt_number,
                        event_data
                    ) VALUES (?, ?, ?, ?, ?)`,
                    [
                        jobId,
                        'security_clearance_recorded',
                        job.milestone,
                        job.attempt_count,
                        JSON.stringify({
                            status: proposed.status,
                            originalSha256:
                                proposed.original_sha256,
                            candidateSha256:
                                proposed.candidate_sha256,
                            policyVersion:
                                proposed.policy_version
                        })
                    ]
                );

                require(
                    event.affectedRows === 1,
                    'security_event_insert_failed'
                );

                return {
                    created: true,
                    clearance: await readClearance(
                        connection, jobId
                    )
                };
            }
        );
    }

    async function getPreparationState(jobId, token) {
        return repository.withTransaction(
            async connection => {
                const job = await ownedJob(
                    connection, jobId, token
                );

                const clearance = await readClearance(
                    connection, jobId
                );

                const id = Number(job.id);
                const bytes = Number(job.package_bytes);

                require(
                    Number.isSafeInteger(id) &&
                    id > 0 &&
                    String(id) === String(job.id) &&
                    Number.isSafeInteger(bytes) &&
                    bytes > 0 &&
                    bytes <= 32 * 1024 * 1024 &&
                    String(bytes) === String(job.package_bytes) &&
                    /^[a-f0-9]{64}$/.test(job.package_sha256),
                    'invalid_preparation_job_identity'
                );

                const normalizedJob = {
                    ...job,
                    id,
                    package_bytes: bytes
                };

                if (clearance) {
                    return Object.freeze({
                        job: Object.freeze(normalizedJob),
                        candidate: requireClearedCandidate(
                            normalizedJob, clearance
                        )
                    });
                }

                require(
                    job.milestone === 'package_prepared',
                    'security_clearance_out_of_sequence'
                );

                return Object.freeze({
                    job: Object.freeze(normalizedJob),
                    candidate: null
                });
            }
        );
    }

    async function getClearedCandidate(jobId, token) {
        return repository.withTransaction(
            async connection => {
                const job = await ownedJob(
                    connection, jobId, token
                );

                const clearance = await readClearance(
                    connection, jobId
                );

                return requireClearedCandidate(
                    job, clearance
                );
            }
        );
    }

    async function approveCorrectedCandidate(
        jobId,
        reviewerId,
        sha256,
        bytes
    ) {
        require(
            Number.isSafeInteger(jobId) && jobId > 0 &&
            Number.isSafeInteger(reviewerId) && reviewerId > 0,
            'invalid_approval_identity'
        );

        require(
            typeof sha256 === 'string' &&
            /^[a-f0-9]{64}$/.test(sha256) &&
            Number.isSafeInteger(bytes) &&
            bytes > 0 && bytes <= 32 * 1024 * 1024,
            'invalid_approval_candidate'
        );

        return repository.withTransaction(
            async connection => {
                const [references] = await connection.execute(
                    `SELECT contract_id
                     FROM publication_jobs
                     WHERE id = ?`,
                    [jobId]
                );

                require(
                    references.length === 1,
                    'publication_job_not_found'
                );

                const [contracts] = await connection.execute(
                    `SELECT id, reviewer_id, contract_status
                     FROM author_reviewer_contracts
                     WHERE id = ?
                     FOR UPDATE`,
                    [references[0].contract_id]
                );

                require(
                    contracts.length === 1 &&
                    contracts[0].contract_status === 'active' &&
                    String(contracts[0].reviewer_id) ===
                        String(reviewerId),
                    'reviewer_approval_not_authorized'
                );

                const [jobs] = await connection.execute(
                    `SELECT *
                     FROM publication_jobs
                     WHERE id = ?
                     FOR UPDATE`,
                    [jobId]
                );

                require(
                    jobs.length === 1 &&
                    String(jobs[0].contract_id) ===
                        String(contracts[0].id),
                    'approval_contract_mismatch'
                );

                const job = jobs[0];

                const clearance = await readClearance(
                    connection, jobId
                );

                require(
                    clearance &&
                    clearance.candidate_sha256 === sha256 &&
                    String(clearance.candidate_bytes) ===
                        String(bytes),
                    'approval_candidate_mismatch'
                );

                if (clearance.status === 'corrected_cleared') {
                    require(
                        String(clearance.approved_by_reviewer_id) ===
                            String(reviewerId),
                        'conflicting_reviewer_approval'
                    );

                    requireClearedCandidate(job, clearance);

                    return {
                        approved: true,
                        advanced: false,
                        clearance
                    };
                }

                require(
                    job.status === 'blocked' &&
                    job.milestone === 'package_prepared' &&
                    job.last_error_code ===
                        'reviewer_approval_required' &&
                    job.lock_token === null &&
                    job.lock_expires_at === null &&
                    clearance.status ===
                        'reviewer_approval_required' &&
                    clearance.approved_at === null &&
                    clearance.approved_by_reviewer_id === null,
                    'approval_not_pending'
                );

                // Validate persisted evidence before changing state.
                requireClearedCandidate(job, {
                    ...clearance,
                    status: 'corrected_cleared',
                    approved_by_reviewer_id: reviewerId,
                    approved_at: new Date()
                });

                const [approved] = await connection.execute(
                    `UPDATE publication_security_clearances
                     SET status = 'corrected_cleared',
                         approved_by_reviewer_id = ?,
                         approved_at = UTC_TIMESTAMP()
                     WHERE publication_job_id = ?
                       AND status = 'reviewer_approval_required'
                       AND candidate_sha256 = ?
                       AND candidate_bytes = ?
                       AND approved_at IS NULL
                       AND approved_by_reviewer_id IS NULL`,
                    [reviewerId, jobId, sha256, bytes]
                );

                require(
                    approved.affectedRows === 1,
                    'approval_update_failed'
                );

                const [queued] = await connection.execute(
                    `UPDATE publication_jobs
                     SET status = 'queued',
                         last_error_code = NULL,
                         last_error_message = NULL,
                         next_attempt_at = NULL
                     WHERE id = ?
                       AND status = 'blocked'
                       AND milestone = 'package_prepared'
                       AND last_error_code =
                           'reviewer_approval_required'
                       AND lock_token IS NULL
                       AND lock_expires_at IS NULL`,
                    [jobId]
                );

                require(
                    queued.affectedRows === 1,
                    'approval_resume_failed'
                );

                const [event] = await connection.execute(
                    `INSERT INTO publication_job_events (
                        publication_job_id,
                        event_type,
                        milestone,
                        attempt_number,
                        event_data
                    ) VALUES (?, ?, ?, ?, ?)`,
                    [
                        jobId,
                        'corrected_package_approved',
                        job.milestone,
                        job.attempt_count,
                        JSON.stringify({
                            reviewerId,
                            sha256,
                            bytes
                        })
                    ]
                );

                require(
                    event.affectedRows === 1,
                    'approval_event_failed'
                );

                return {
                    approved: true,
                    advanced: true,
                    clearance: await readClearance(
                        connection, jobId
                    )
                };
            }
        );
    }

    return Object.freeze({
        recordClearance,
        getPreparationState,
        getClearedCandidate,
        approveCorrectedCandidate
    });
}
