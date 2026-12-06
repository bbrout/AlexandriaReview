import {
    DELIVERY_FAILURE_CODE,
    deliveryFailurePolicy,
    readDeliveryFailureCount
} from './retry-policy.js';

import { validatePublicProof } from './public-proof.js';
import { randomUUID } from 'node:crypto';
import {
    requireDurableClearance,
    requireCandidateEvidence
} from './security-enforcement.js';

/**
 * Alexandria Review publication repository.
 *
 * Persistent publication state and event history.
 * Independent of remote journal platforms and settlement.
 */

export function createPublicationRepository(db) {
    const pool = typeof db.promise === 'function'
        ? db.promise()
        : db;

    if (!pool || typeof pool.getConnection !== 'function') {
        throw new TypeError(
            'Publication repository requires a database pool'
        );
    }

    async function withTransaction(operation) {
        const connection = await pool.getConnection();

        let transactionStarted = false;
        let commitAttempted = false;
        let discardConnection = false;

        try {
            await connection.beginTransaction();
            transactionStarted = true;

            const result = await operation(connection);

            commitAttempted = true;
            await connection.commit();
            transactionStarted = false;

            return result;

        } catch (error) {
            if (commitAttempted) {
                discardConnection = true;

                const uncertain = new Error(
                    'publication_commit_outcome_unknown',
                    { cause: error }
                );

                uncertain.code =
                    'PUBLICATION_COMMIT_OUTCOME_UNKNOWN';

                throw uncertain;
            }

            if (transactionStarted) {
                try {
                    await connection.rollback();
                } catch (rollbackError) {
                    discardConnection = true;

                    console.error(
                        'Publication repository rollback failed:',
                        rollbackError.code || rollbackError.name
                    );
                }
            } else {
                discardConnection = true;
            }

            throw error;

        } finally {
            if (discardConnection) {
                connection.destroy();
            } else {
                connection.release();
            }
        }
    }

    async function getJobById(jobId) {
        const [rows] = await pool.execute(
            'SELECT * FROM publication_jobs WHERE id = ?',
            [jobId]
        );

        return rows[0] || null;
    }

    async function getJobByContract(contractId) {
        const [rows] = await pool.execute(
            'SELECT * FROM publication_jobs WHERE contract_id = ?',
            [contractId]
        );

        return rows[0] || null;
    }

    async function createJob(input) {
        return withTransaction(connection =>
            createJobInTransaction(connection, input)
        );
    }

    async function createJobInTransaction(connection, input) {
        if (
            !connection ||
            typeof connection.execute !== 'function'
        ) {
            throw new Error(
                'Publication transaction connection required'
            );
        }


        const {
            contractId,
            journalId,
            submissionId,
            integrationType,
            integrationIdentifier,
            packageSha256,
            packageBytes
        } = input;

        for (const value of [
            contractId,
            journalId,
            submissionId,
            packageBytes
        ]) {
            if (!Number.isSafeInteger(value) || value <= 0) {
                throw new Error('Invalid publication job numeric field');
            }
        }

        if (!/^[a-z0-9_-]{1,32}$/.test(integrationType)) {
            throw new Error('Invalid integration type');
        }

        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(
            integrationIdentifier
        )) {
            throw new Error('Invalid integration identifier');
        }

        if (!/^[a-f0-9]{64}$/.test(packageSha256)) {
            throw new Error('Invalid package SHA-256');
        }


            const [contracts] = await connection.execute(
                `SELECT id, submission_id, selected_journal_id
                 FROM author_reviewer_contracts
                 WHERE id = ?
                 FOR UPDATE`,
                [contractId]
            );

            if (contracts.length !== 1) {
                throw new Error('Publication contract not found');
            }

            const contract = contracts[0];

            if (
                String(contract.submission_id) !== String(submissionId) ||
                String(contract.selected_journal_id) !== String(journalId)
            ) {
                throw new Error(
                    'Publication job does not match contract'
                );
            }

            const [existing] = await connection.execute(
                `SELECT * FROM publication_jobs
                 WHERE contract_id = ?
                 FOR UPDATE`,
                [contractId]
            );

            if (existing.length) {
                const job = existing[0];

                if (
                    String(job.journal_id) !== String(journalId) ||
                    String(job.ar_submission_id) !== String(submissionId) ||
                    job.integration_type !== integrationType ||
                    job.integration_identifier !== integrationIdentifier ||
                    job.package_sha256 !== packageSha256 ||
                    String(job.package_bytes) !== String(packageBytes)
                ) {
                    throw new Error(
                        'Existing publication job has conflicting details'
                    );
                }

                return { created: false, job };
            }

            const [result] = await connection.execute(
                `INSERT INTO publication_jobs (
                    contract_id,
                    journal_id,
                    ar_submission_id,
                    integration_type,
                    integration_identifier,
                    package_sha256,
                    package_bytes
                ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    contractId,
                    journalId,
                    submissionId,
                    integrationType,
                    integrationIdentifier,
                    packageSha256,
                    packageBytes
                ]
            );

            const jobId = result.insertId;

            await connection.execute(
                `INSERT INTO publication_job_events (
                    publication_job_id,
                    event_type,
                    milestone,
                    attempt_number,
                    event_data
                ) VALUES (?, ?, ?, ?, ?)`,
                [
                    jobId,
                    'job_created',
                    'package_prepared',
                    0,
                    JSON.stringify({
                        integrationIdentifier,
                        packageSha256,
                        packageBytes
                    })
                ]
            );

            const [rows] = await connection.execute(
                'SELECT * FROM publication_jobs WHERE id = ?',
                [jobId]
            );

            return {
                created: true,
                job: rows[0]
            };
    }

    async function acquireLock(jobId, leaseSeconds = 300) {
        if (
            !Number.isInteger(leaseSeconds) ||
            leaseSeconds < 30 ||
            leaseSeconds > 3600
        ) {
            throw new Error('Invalid publication lock duration');
        }

        const token = randomUUID();

        return withTransaction(async connection => {
            const [rows] = await connection.execute(
                `SELECT *,
                    (lock_expires_at > UTC_TIMESTAMP()) AS lock_active
                 FROM publication_jobs
                 WHERE id = ?
                 FOR UPDATE`,
                [jobId]
            );

            if (!rows.length) {
                throw new Error('Publication job not found');
            }

            const job = rows[0];

            if (job.lock_token && job.lock_active) {
                return {
                    acquired: false,
                    reason: 'already_locked'
                };
            }

            // Confirmed publication belongs to the
            // independent settlement execution phase.

            if (
                job.status === 'published' ||
                job.status === 'settled' ||
                job.milestone === 'publication_verified' ||
                job.milestone === 'settlement_completed'
            ) {
                return {
                    acquired: false,
                    reason: 'publication_already_confirmed'
                };
            }

            if (!['queued', 'retry_pending', 'running',
                  'scheduled'].includes(job.status)) {
                return {
                    acquired: false,
                    reason: 'status_not_executable'
                };
            }

            const [result] = await connection.execute(
                `UPDATE publication_jobs
                 SET lock_token = ?,
                     lock_expires_at = TIMESTAMPADD(
                         SECOND, ?, UTC_TIMESTAMP()
                     ),
                     attempt_count = attempt_count + 1,
                     status = 'running'
                 WHERE id = ?
                   AND (
                       next_attempt_at IS NULL
                       OR next_attempt_at <= UTC_TIMESTAMP()
                   )`,
                [token, leaseSeconds, jobId]
            );

            if (result.affectedRows !== 1) {
                return {
                    acquired: false,
                    reason: 'retry_not_due'
                };
            }

            const recoveryRequired =
                job.status === 'running' ||
                job.status === 'retry_pending' ||
                Boolean(job.lock_token);

            await connection.execute(
                `INSERT INTO publication_job_events (
                    publication_job_id,
                    event_type,
                    milestone,
                    attempt_number,
                    event_data
                ) VALUES (?, ?, ?, ?, ?)`,
                [
                    jobId,
                    'lock_acquired',
                    job.milestone,
                    Number(job.attempt_count) + 1,
                    JSON.stringify({
                        previousStatus: job.status,
                        recoveryRequired,
                        leaseSeconds
                    })
                ]
            );

            const [updated] = await connection.execute(
                'SELECT * FROM publication_jobs WHERE id = ?',
                [jobId]
            );

            return {
                acquired: true,
                token,
                recoveryRequired,
                previousStatus: job.status,
                job: updated[0]
            };
        });
    }

    async function renewLock(jobId, token, leaseSeconds = 300) {
        if (
            !Number.isInteger(leaseSeconds) ||
            leaseSeconds < 30 ||
            leaseSeconds > 3600
        ) {
            throw new Error('Invalid publication lock duration');
        }

        const [result] = await pool.execute(
            `UPDATE publication_jobs
             SET lock_expires_at = TIMESTAMPADD(
                 SECOND, ?, UTC_TIMESTAMP()
             )
             WHERE id = ?
               AND lock_token = ?
               AND lock_expires_at > UTC_TIMESTAMP()
               AND status = 'running'`,
            [leaseSeconds, jobId, token]
        );

        return result.affectedRows === 1;
    }

    const milestoneSequence = Object.freeze([
        'package_prepared',
        'submission_created',
        'metadata_uploaded',
        'submission_file_uploaded',
        'submission_submitted',
        'production_ready',
        'galley_created',
        'galley_attached',
        'galley_verified',
        'issue_assigned',
        'publication_verified',
        'settlement_completed'
    ]);

    const milestoneFields = Object.freeze({
        submission_created: [
            'remote_submission_id',
            'remote_publication_id'
        ],
        submission_file_uploaded: [
            'remote_submission_file_id'
        ],
        galley_created: [
            'remote_galley_id'
        ],
        galley_attached: [
            'remote_galley_file_id'
        ],
        issue_assigned: [
            'remote_issue_id'
        ]
    });

    async function requireOwnedJob(connection, jobId, token) {
        if (typeof token !== 'string' || !token.length) {
            throw new Error('Publication lock token required');
        }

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

        if (rows.length !== 1) {
            throw new Error(
                'Publication execution lock lost or expired'
            );
        }

        return rows[0];
    }

    async function recordMilestone(
        jobId,
        token,
        milestone,
        fields = {},
        evidence = {}
    ) {
        const targetIndex = milestoneSequence.indexOf(milestone);

        if (
            targetIndex <= 0 ||
            milestone === 'publication_verified' ||
            milestone === 'settlement_completed'
        ) {
            throw new Error('Invalid ordinary publication milestone');
        }

        const allowedFields = milestoneFields[milestone] || [];

        for (const field of Object.keys(fields)) {
            if (!allowedFields.includes(field)) {
                throw new Error(
                    'Unexpected publication milestone field: ' + field
                );
            }
        }

        for (const field of allowedFields) {
            if (!Object.hasOwn(fields, field)) {
                throw new Error(
                    'Required publication identifier missing: ' + field
                );
            }

            if (
                typeof fields[field] !== 'string' ||
                !fields[field].trim() ||
                fields[field].length > 128
            ) {
                throw new Error(
                    'Invalid remote identifier: ' + field
                );
            }
        }

        return withTransaction(async connection => {
            const job = await requireOwnedJob(
                connection, jobId, token
            );

            await requireDurableClearance(
                connection, job
            );

            const currentIndex = milestoneSequence.indexOf(
                job.milestone
            );

            if (currentIndex < 0) {
                throw new Error('Unknown persisted publication milestone');
            }

            for (const field of allowedFields) {
                if (
                    job[field] !== null &&
                    job[field] !== fields[field]
                ) {
                    throw new Error(
                        'Conflicting remote identifier: ' + field
                    );
                }
            }

            if (targetIndex === currentIndex) {
                for (const field of allowedFields) {
                    if (job[field] !== fields[field]) {
                        throw new Error(
                            'Incomplete persisted milestone: ' + field
                        );
                    }
                }

                return {
                    advanced: false,
                    job
                };
            }

            if (targetIndex !== currentIndex + 1) {
                throw new Error(
                    'Invalid publication milestone transition: ' +
                    job.milestone + ' -> ' + milestone
                );
            }

            const assignments = ['milestone = ?'];
            const parameters = [milestone];

            for (const field of allowedFields) {
                assignments.push(field + ' = ?');
                parameters.push(fields[field]);
            }

            parameters.push(jobId, token);

            const [result] = await connection.execute(
                `UPDATE publication_jobs
                 SET ${assignments.join(', ')}
                 WHERE id = ?
                   AND lock_token = ?
                   AND lock_expires_at > UTC_TIMESTAMP()
                   AND status = 'running'`,
                parameters
            );

            if (result.affectedRows !== 1) {
                throw new Error(
                    'Publication lock lost during milestone update'
                );
            }

            await connection.execute(
                `INSERT INTO publication_job_events (
                    publication_job_id,
                    event_type,
                    milestone,
                    attempt_number,
                    event_data
                ) VALUES (?, ?, ?, ?, ?)`,
                [
                    jobId,
                    'milestone_completed',
                    milestone,
                    job.attempt_count,
                    JSON.stringify({
                        previousMilestone: job.milestone,
                        identifiers: fields,
                        evidence
                    })
                ]
            );

            const [updated] = await connection.execute(
                'SELECT * FROM publication_jobs WHERE id = ?',
                [jobId]
            );

            return {
                advanced: true,
                job: updated[0]
            };
        });
    }

    async function suspendJob(
        jobId,
        token,
        {
            status,
            errorCode = null,
            errorMessage = null,
            retrySeconds = null
        }
    ) {
        if (![
            'retry_pending',
            'blocked',
            'scheduled'
        ].includes(status)) {
            throw new Error('Invalid publication suspension status');
        }

        if (status === 'blocked') {
            if (retrySeconds !== null) {
                throw new Error(
                    'Blocked jobs cannot have automatic retries'
                );
            }
        } else {
            if (
                !Number.isInteger(retrySeconds) ||
                retrySeconds < 30 ||
                retrySeconds > 604800
            ) {
                throw new Error('Invalid publication retry interval');
            }
        }

        if (
            errorCode !== null &&
            (
                typeof errorCode !== 'string' ||
                !/^[A-Za-z0-9_.:-]{1,128}$/.test(errorCode)
            )
        ) {
            throw new Error('Invalid publication error code');
        }

        if (
            errorMessage !== null &&
            (
                typeof errorMessage !== 'string' ||
                errorMessage.length > 2000
            )
        ) {
            throw new Error('Invalid publication error message');
        }

        if (
            status !== 'scheduled' &&
            (!errorCode || !errorMessage)
        ) {
            throw new Error('Publication failure details required');
        }

        if (
            status === 'scheduled' &&
            (errorCode !== null || errorMessage !== null)
        ) {
            throw new Error(
                'Scheduled publication is not a failure'
            );
        }

        return withTransaction(async connection => {
            const job = await requireOwnedJob(
                connection, jobId, token
            );

            let deliveryFailure = null;

            // The job row is locked before counting
            // previous failures. The resulting status
            // and event are committed together.

            if (errorCode === DELIVERY_FAILURE_CODE) {
                const previousFailures =
                    await readDeliveryFailureCount(
                        connection, jobId
                    );

                deliveryFailure =
                    deliveryFailurePolicy(previousFailures);

                status = deliveryFailure.status;
                errorMessage = deliveryFailure.errorMessage;
                retrySeconds = deliveryFailure.retrySeconds;
            }


            if (
                status === 'scheduled' &&
                job.milestone !== 'issue_assigned'
            ) {
                throw new Error(
                    'Publication cannot be scheduled before issue assignment'
                );
            }

            const [result] = await connection.execute(
                `UPDATE publication_jobs
                 SET status = ?,
                     last_error_code = ?,
                     last_error_message = ?,
                     next_attempt_at = TIMESTAMPADD(
                         SECOND, ?, UTC_TIMESTAMP()
                     ),
                     lock_token = NULL,
                     lock_expires_at = NULL
                 WHERE id = ?
                   AND lock_token = ?
                   AND lock_expires_at > UTC_TIMESTAMP()
                   AND status = 'running'`,
                [
                    status,
                    errorCode,
                    errorMessage,
                    retrySeconds,
                    jobId,
                    token
                ]
            );

            if (result.affectedRows !== 1) {
                throw new Error(
                    'Publication lock lost during suspension'
                );
            }

            const eventType = {
                retry_pending: 'retry_scheduled',
                blocked: 'job_blocked',
                scheduled: 'awaiting_publication'
            }[status];

            await connection.execute(
                `INSERT INTO publication_job_events (
                    publication_job_id,
                    event_type,
                    milestone,
                    attempt_number,
                    event_data
                ) VALUES (?, ?, ?, ?, ?)`,
                [
                    jobId,
                    eventType,
                    job.milestone,
                    job.attempt_count,
                    JSON.stringify({
                        status,
                        errorCode,
                        errorMessage,
                        retrySeconds,
                        ...(deliveryFailure
                            ? {
                                deliveryFailureCount:
                                    deliveryFailure.failureCount,
                                maximumDeliveryFailures:
                                    deliveryFailure.maximumFailures,
                                escalationRequired:
                                    deliveryFailure.exhausted
                            }
                            : {})
                    })
                ]
            );

            const [updated] = await connection.execute(
                'SELECT * FROM publication_jobs WHERE id = ?',
                [jobId]
            );

            return updated[0];
        });
    }

    async function confirmPublication(jobId, token, evidence) {
        const {
            submissionId,
            publicationId,
            galleyId,
            issueId,
            sha256,
            bytes,
            published,
            publishedAt,
            publicationUrl,
            publicProof = null
        } = evidence;

        if (published !== true) {
            throw new Error('Remote publication is not confirmed');
        }

        if (
            typeof publishedAt !== 'string' ||
            !Number.isFinite(Date.parse(publishedAt))
        ) {
            throw new Error('Invalid remote publication date');
        }

        const publishedDate = new Date(publishedAt);

        if (publishedDate.getTime() > Date.now()) {
            throw new Error('Remote publication date is in the future');
        }

        if (
            typeof publicationUrl !== 'string' ||
            publicationUrl.length > 2048
        ) {
            throw new Error('Invalid publication URL');
        }

        const url = new URL(publicationUrl);

        if (
            url.protocol !== 'https:' ||
            url.username ||
            url.password
        ) {
            throw new Error('Invalid publication URL security');
        }

        if (
            typeof sha256 !== 'string' ||
            !/^[a-f0-9]{64}$/.test(sha256) ||
            !Number.isSafeInteger(bytes) ||
            bytes <= 0
        ) {
            throw new Error('Invalid publication package evidence');
        }

        const publishedSqlDate = publishedDate
            .toISOString()
            .slice(0, 19)
            .replace('T', ' ');

        return withTransaction(async connection => {
            const job = await requireOwnedJob(
                connection, jobId, token
            );

            if (job.milestone !== 'issue_assigned') {
                throw new Error(
                    'Publication verification attempted out of sequence'
                );
            }

            const identifiers = {
                remote_submission_id: submissionId,
                remote_publication_id: publicationId,
                remote_galley_id: galleyId,
                remote_issue_id: issueId
            };

            for (const [field, value] of Object.entries(
                identifiers
            )) {
                if (
                    typeof value !== 'string' ||
                    !value.length ||
                    job[field] !== value
                ) {
                    throw new Error(
                        'Publication evidence mismatch: ' + field
                    );
                }
            }

            const candidate =
                await requireDurableClearance(
                    connection, job
                );

            requireCandidateEvidence(
                candidate, { sha256, bytes }
            );

            const validatedPublicProof =
                validatePublicProof(
                    publicProof, evidence
                );

            const [result] = await connection.execute(
                `UPDATE publication_jobs
                 SET milestone = 'publication_verified',
                     status = 'published',
                     remote_publication_url = ?,
                     remote_published_at = ?,
                     publication_verified_at = UTC_TIMESTAMP(),
                     last_error_code = NULL,
                     last_error_message = NULL,
                     next_attempt_at = NULL,
                     lock_token = NULL,
                     lock_expires_at = NULL
                 WHERE id = ?
                   AND lock_token = ?
                   AND lock_expires_at > UTC_TIMESTAMP()
                   AND status = 'running'`,
                [
                    publicationUrl,
                    publishedSqlDate,
                    jobId,
                    token
                ]
            );

            if (result.affectedRows !== 1) {
                throw new Error(
                    'Publication lock lost during confirmation'
                );
            }

            await connection.execute(
                `INSERT INTO publication_job_events (
                    publication_job_id,
                    event_type,
                    milestone,
                    attempt_number,
                    event_data
                ) VALUES (?, ?, ?, ?, ?)`,
                [
                    jobId,
                    'publication_confirmed',
                    'publication_verified',
                    job.attempt_count,
                    JSON.stringify({
                        submissionId,
                        publicationId,
                        galleyId,
                        issueId,
                        sha256,
                        bytes,
                        publishedAt,
                        publicationUrl,
                        publicProof:
                            validatedPublicProof,
                        publicProofVersion: 1
                    })
                ]
            );

            const [updated] = await connection.execute(
                'SELECT * FROM publication_jobs WHERE id = ?',
                [jobId]
            );

            return {
                confirmed: true,
                advanced: true,
                job: updated[0]
            };
        });
    }


    async function recordSettlementCompletion(contractId) {
        if (
            !Number.isSafeInteger(contractId) ||
            contractId <= 0
        ) {
            throw new Error('Invalid settlement contract identifier');
        }

        return withTransaction(async connection => {
            // Preserve contract-before-obligation locking.
            // This method performs no financial writes.

            const [contracts] = await connection.execute(
                `SELECT id,
                        selected_journal_id,
                        submission_id,
                        contract_status,
                        settlement_status,
                        escrow_locked,
                        fulfilled_at
                 FROM author_reviewer_contracts
                 WHERE id = ?
                 FOR UPDATE`,
                [contractId]
            );

            if (contracts.length !== 1) {
                throw new Error('Settlement contract not found');
            }

            const contract = contracts[0];

            if (
                contract.contract_status !== 'fulfilled' ||
                contract.settlement_status !== 'complete' ||
                Number(contract.escrow_locked) !== 0 ||
                !contract.fulfilled_at
            ) {
                throw new Error('Contract settlement not completed');
            }

            const [obligations] = await connection.execute(
                `SELECT id,
                        journal_id,
                        status,
                        settled_at
                 FROM settlement_obligations
                 WHERE contract_id = ?
                 FOR UPDATE`,
                [contractId]
            );

            if (
                obligations.length !== 1 ||
                obligations[0].status !== 'settled' ||
                !obligations[0].settled_at
            ) {
                throw new Error('Settlement obligation not completed');
            }

            const obligation = obligations[0];

            const [jobs] = await connection.execute(
                `SELECT *
                 FROM publication_jobs
                 WHERE contract_id = ?
                 FOR UPDATE`,
                [contractId]
            );

            if (jobs.length !== 1) {
                throw new Error('Publication job not found');
            }

            const job = jobs[0];

            if (
                String(job.journal_id) !==
                    String(contract.selected_journal_id) ||
                String(job.journal_id) !==
                    String(obligation.journal_id) ||
                String(job.ar_submission_id) !==
                    String(contract.submission_id)
            ) {
                throw new Error('Publication settlement identity mismatch');
            }

            if (
                !job.publication_verified_at ||
                !job.remote_published_at ||
                !job.remote_publication_url ||
                job.lock_token !== null ||
                job.lock_expires_at !== null
            ) {
                throw new Error('Incomplete publication confirmation');
            }

            if (
                job.status === 'settled' &&
                job.milestone === 'settlement_completed'
            ) {
                if (!job.settlement_completed_at) {
                    throw new Error(
                        'Incomplete persisted settlement completion'
                    );
                }

                return {
                    completed: true,
                    advanced: false,
                    job
                };
            }

            if (
                job.status !== 'published' ||
                job.milestone !== 'publication_verified' ||
                job.settlement_completed_at !== null
            ) {
                throw new Error(
                    'Invalid publication settlement transition'
                );
            }

            const [result] = await connection.execute(
                `UPDATE publication_jobs
                 SET status = 'settled',
                     milestone = 'settlement_completed',
                     settlement_completed_at = UTC_TIMESTAMP(),
                     last_error_code = NULL,
                     last_error_message = NULL,
                     next_attempt_at = NULL
                 WHERE id = ?
                   AND status = 'published'
                   AND milestone = 'publication_verified'
                   AND settlement_completed_at IS NULL
                   AND lock_token IS NULL
                   AND lock_expires_at IS NULL`,
                [job.id]
            );

            if (result.affectedRows !== 1) {
                throw new Error(
                    'Publication settlement completion update failed'
                );
            }

            await connection.execute(
                `INSERT INTO publication_job_events (
                    publication_job_id,
                    event_type,
                    milestone,
                    attempt_number,
                    event_data
                ) VALUES (?, ?, ?, ?, ?)`,
                [
                    job.id,
                    'settlement_completed',
                    'settlement_completed',
                    job.attempt_count,
                    JSON.stringify({
                        contractId: String(contractId),
                        obligationId: String(obligation.id)
                    })
                ]
            );

            const [updated] = await connection.execute(
                'SELECT * FROM publication_jobs WHERE id = ?',
                [job.id]
            );

            return {
                completed: true,
                advanced: true,
                job: updated[0]
            };
        });
    }

    return Object.freeze({
        withTransaction,
        getJobById,
        getJobByContract,
        createJob,
        createJobInTransaction,
        acquireLock,
        renewLock,
        recordMilestone,
        suspendJob,
        confirmPublication,
        recordSettlementCompletion
    });
}
