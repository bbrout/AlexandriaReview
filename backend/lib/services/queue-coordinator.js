function requireState(condition, code) {
    if (!condition) {
        throw Object.assign(new Error(code), { code });
    }
}

function normalizeId(value) {
    const id = String(value);

    requireState(
        /^[1-9]\d*$/.test(id) &&
        Number.isSafeInteger(Number(id)),
        'invalid_queue_identity'
    );

    return Number(id);
}

export function createQueueCoordinator({
    db,
    publicationService,
    settlementService,
    enablePublication = false,
    enableSettlement = false,
    batchSize = 20,
    onError = () => {}
}) {
    requireState(
        typeof db?.execute === 'function',
        'queue_database_required'
    );

    requireState(
        typeof publicationService?.advance === 'function',
        'queue_publication_service_required'
    );

    requireState(
        typeof settlementService?.advance === 'function',
        'queue_settlement_service_required'
    );

    requireState(
        Number.isInteger(batchSize) &&
        batchSize >= 1 &&
        batchSize <= 100,
        'invalid_queue_batch_size'
    );

    requireState(
        typeof enablePublication === 'boolean' &&
        typeof enableSettlement === 'boolean',
        'invalid_queue_execution_flags'
    );

    let running = false;

    // Rotate through eligible jobs rather than repeatedly
    // selecting the oldest unresolved contracts.
    let lastExaminedId = 0;

    async function readJob(jobId) {
        const [rows] = await db.execute(`
            SELECT
                id,
                contract_id,
                status,
                milestone
            FROM publication_jobs
            WHERE id = ?
        `, [jobId]);

        requireState(
            rows.length === 1,
            'queue_job_missing'
        );

        requireState(
            normalizeId(rows[0].id) === jobId,
            'queue_job_identity_mismatch'
        );

        return rows[0];
    }

    async function advanceJob(value) {
        const jobId = normalizeId(value);
        const job = await readJob(jobId);
        const contractId = normalizeId(job.contract_id);

        if (job.status === 'settled') {
            return {
                jobId,
                contractId,
                action: 'already_settled'
            };
        }

        if (job.status === 'blocked') {
            return {
                jobId,
                contractId,
                action: 'blocked'
            };
        }

        if (job.status === 'published') {
            requireState(
                job.milestone === 'publication_verified',
                'queue_publication_not_verified'
            );

            if (!enableSettlement) {
                return {
                    jobId,
                    contractId,
                    action: 'settlement_disabled'
                };
            }

            // Recover submission synchronization before
            // allowing the settlement engine to proceed.

            await publicationService.advance(jobId);

            const confirmed = await readJob(jobId);

            requireState(
                normalizeId(confirmed.contract_id) ===
                    contractId,
                'queue_contract_identity_changed'
            );

            if (confirmed.status === 'settled') {
                return {
                    jobId,
                    contractId,
                    action: 'already_settled'
                };
            }

            requireState(
                confirmed.status === 'published' &&
                confirmed.milestone === 'publication_verified',
                'queue_publication_state_changed'
            );

            const result =
                await settlementService.advance(contractId);

            return {
                jobId,
                contractId,
                action: 'settlement_step',
                result
            };
        }

        requireState(
            [
                'queued',
                'retry_pending',
                'scheduled',
                'running'
            ].includes(job.status),
            'invalid_queue_job_status'
        );

        if (!enablePublication) {
            return {
                jobId,
                contractId,
                action: 'publication_disabled'
            };
        }

        const result =
            await publicationService.advance(jobId);

        // Settlement is deliberately deferred until
        // the next pass, when durable publication state
        // is read again from the database.

        return {
            jobId,
            contractId,
            action: 'publication_step',
            result
        };
    }

    async function runOnce() {
        if (running) {
            return {
                skipped: true,
                reason: 'queue_pass_already_running'
            };
        }

        running = true;

        try {
            const [jobs] = await db.execute(`
                SELECT id
                FROM publication_jobs
                WHERE
                    (
                        ? = 1
                        AND status IN (
                            'queued',
                            'retry_pending',
                            'scheduled',
                            'running'
                        )
                        AND (
                            next_attempt_at IS NULL
                            OR next_attempt_at <= UTC_TIMESTAMP()
                        )
                        AND (
                            lock_token IS NULL
                            OR lock_expires_at <= UTC_TIMESTAMP()
                        )
                    )
                    OR (
                        ? = 1
                        AND status = 'published'
                        AND milestone = 'publication_verified'
                    )
                ORDER BY
                    CASE WHEN id > ? THEN 0 ELSE 1 END,
                    id ASC
                LIMIT ?
            `, [
                Number(enablePublication),
                Number(enableSettlement),
                lastExaminedId,
                batchSize
            ]);

            const results = [];

            for (const job of jobs) {
                try {
                    lastExaminedId = normalizeId(job.id);
                    results.push(
                        await advanceJob(job.id)
                    );
                } catch (error) {
                    const failure = {
                        jobId: String(job.id),
                        action: 'error',
                        code: error.code || 'queue_step_failed'
                    };

                    results.push(failure);

                    try {
                        await onError(failure);
                    } catch {
                        // Reporting must not stop the queue.
                    }
                }
            }

            return {
                skipped: false,
                examined: jobs.length,
                results
            };

        } finally {
            running = false;
        }
    }

    return Object.freeze({
        advanceJob,
        runOnce
    });
}
