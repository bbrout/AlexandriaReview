import {
    createPublicationRepository
} from '../publication/repository.js';

import {
    createSecurityRepository
} from '../publication/security-repository.js';

import {
    createPublicationSecurityGateway
} from '../publication/security-gateway.js';

import {
    createPublicationExecutor
} from '../publication/execute-publication.js';

function normalizeId(value) {
    if (
        typeof value !== 'number' &&
        typeof value !== 'string'
    ) {
        throw new Error('invalid_publication_job_id');
    }

    const id = String(value);

    if (
        !/^[1-9]\d*$/.test(id) ||
        !Number.isSafeInteger(Number(id))
    ) {
        throw new Error('invalid_publication_job_id');
    }

    return Number(id);
}

export function createPublicationService({
    db,
    loadExecutionContext,
    repository = createPublicationRepository(db),
    executor = createPublicationExecutor({
        repository,
        gateway: createPublicationSecurityGateway({
            securityRepository:
                createSecurityRepository(repository)
        })
    })
}) {
    if (typeof loadExecutionContext !== 'function') {
        throw new Error('publication_context_loader_required');
    }

    async function synchronizeSubmission(jobId) {
        return repository.withTransaction(async conn => {
            const [jobs] = await conn.execute(`
                SELECT
                    id,
                    contract_id,
                    ar_submission_id,
                    status,
                    milestone,
                    remote_published_at,
                    publication_verified_at,
                    remote_publication_url
                FROM publication_jobs
                WHERE id = ?
                FOR UPDATE
            `, [jobId]);

            if (jobs.length !== 1) {
                throw new Error('publication_job_missing');
            }

            const job = jobs[0];

            const confirmed =
                (
                    job.status === 'published' &&
                    job.milestone === 'publication_verified'
                ) || (
                    job.status === 'settled' &&
                    job.milestone === 'settlement_completed'
                );

            if (
                !confirmed ||
                !job.remote_published_at ||
                !job.publication_verified_at ||
                !job.remote_publication_url
            ) {
                throw new Error('publication_not_verified');
            }

            const [rows] = await conn.execute(`
                SELECT
                    s.id,
                    s.status,
                    s.published_at
                FROM submissions s
                JOIN author_reviewer_contracts c
                  ON c.submission_id = s.id
                 AND c.author_id = s.author_id
                WHERE c.id = ?
                  AND s.id = ?
                FOR UPDATE
            `, [
                job.contract_id,
                job.ar_submission_id
            ]);

            if (rows.length !== 1) {
                throw new Error('publication_submission_mismatch');
            }

            const submission = rows[0];

            if (submission.status === 'published') {
                if (
                    !submission.published_at ||
                    new Date(submission.published_at).getTime() !==
                    new Date(job.remote_published_at).getTime()
                ) {
                    throw new Error('publication_date_mismatch');
                }

                return {
                    synchronized: true,
                    advanced: false
                };
            }

            if (
                submission.published_at !== null ||
                ![
                    'uploaded',
                    'submitted',
                    'under_review',
                    'reviewed'
                ].includes(submission.status)
            ) {
                throw new Error('invalid_submission_state');
            }

            const [updated] = await conn.execute(`
                UPDATE submissions
                SET status = 'published',
                    published_at = ?
                WHERE id = ?
                  AND published_at IS NULL
            `, [
                job.remote_published_at,
                submission.id
            ]);

            if (updated.affectedRows !== 1) {
                throw new Error('submission_update_failed');
            }

            return {
                synchronized: true,
                advanced: true
            };
        });
    }

    async function advance(value) {
        const jobId = normalizeId(value);

        const [rows] = await db.execute(`
            SELECT
                id,
                contract_id,
                status,
                milestone
            FROM publication_jobs
            WHERE id = ?
        `, [jobId]);

        if (rows.length !== 1) {
            throw new Error('publication_job_missing');
        }

        const job = rows[0];

        if (
            job.status === 'published' ||
            job.status === 'settled'
        ) {
            await synchronizeSubmission(jobId);

            return {
                status: job.status,
                jobId,
                recovered: true
            };
        }

        if (job.status === 'blocked') {
            return {
                status: 'blocked',
                jobId
            };
        }

        if (![
            'queued',
            'retry_pending',
            'scheduled',
            'running'
        ].includes(job.status)) {
            throw new Error('invalid_publication_job_state');
        }

        const context = await loadExecutionContext(jobId);

        if (
            !context ||
            Number(context.jobId) !== jobId ||
            String(context.contractId) !==
                String(job.contract_id)
        ) {
            throw new Error('publication_context_mismatch');
        }

        if (
            typeof context.source !== 'string' ||
            !context.adapter ||
            !context.metadata ||
            !context.completion
        ) {
            throw new Error('publication_context_incomplete');
        }

        const result = await executor.execute({
            jobId,
            source: context.source,
            adapter: context.adapter,
            metadata: context.metadata,
            sectionId: context.sectionId,
            locale: context.locale,
            genreId: context.genreId,
            completion: context.completion
        });

        if (!result || typeof result.status !== 'string') {
            throw new Error('invalid_publication_result');
        }

        if (result.status === 'published') {
            await synchronizeSubmission(jobId);
        }

        return result;
    }

    return Object.freeze({ advance });
}
