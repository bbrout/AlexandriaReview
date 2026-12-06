import {
    classifyPublicationFailure
} from './failure-classification.js';

import { completePublication } from './complete-publication.js';
import { verifyPublicPackage } from './verify-public-package.js';

function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

const milestones = Object.freeze([
    'package_prepared',
    'submission_created',
    'metadata_uploaded',
    'submission_file_uploaded',
    'submission_submitted',
    'production_ready',
    'galley_created',
    'galley_attached',
    'galley_verified',
    'issue_assigned'
]);

function positiveId(value) {
    return (
        /^[1-9][0-9]*$/.test(String(value)) &&
        Number.isSafeInteger(Number(value))
    );
}

export function createPublicationExecutor({
    repository,
    gateway
} = {}) {
    for (const method of [
        'acquireLock',
        'renewLock',
        'recordMilestone',
        'suspendJob'
    ]) {
        require(
            typeof repository?.[method] === 'function',
            'invalid_publication_repository'
        );
    }

    for (const method of [
        'prepareJob',
        'deliverSubmissionFile'
    ]) {
        require(
            typeof gateway?.[method] === 'function',
            'invalid_publication_gateway'
        );
    }

    async function execute({
        jobId,
        source,
        adapter,
        metadata,
        sectionId,
        locale,
        genreId,
        completion = null
    } = {}) {
        require(
            Number.isSafeInteger(jobId) &&
            jobId > 0,
            'invalid_publication_job_id'
        );

        require(
            typeof adapter?.createSubmission ===
                'function' &&
            typeof adapter?.deliverMetadata ===
                'function',
            'invalid_publication_adapter'
        );

        require(
            metadata &&
            typeof metadata === 'object' &&
            positiveId(sectionId) &&
            typeof locale === 'string' &&
            locale.length > 0,
            'invalid_publication_metadata'
        );

        if (completion !== null) {
            require(
                completion &&
                Array.isArray(completion.contributors) &&
                completion.contributors.length > 0 &&
                positiveId(completion.userGroupId) &&
                positiveId(completion.remoteIssueId) &&
                ['continuous', 'issue'].includes(
                    completion.publishMode
                ) &&
                typeof completion.baseUrl === 'string' &&
                typeof repository.confirmPublication ===
                    'function',
                'invalid_publication_completion_configuration'
            );

            require(
                Number(metadata.sectionId) ===
                    Number(sectionId),
                'publication_section_configuration_conflict'
            );

            for (const method of [
                'deliverContributors',
                'verifyContributors',
                'readSubmissionFileChecksum',
                'readEditorialState',
                'submitSubmission',
                'promoteToCopyediting',
                'acceptExternalReview',
                'promoteToProduction',
                'sendToProduction',
                'createGalley',
                'assignIssue',
                'publishPublication',
                'verifyPublication'
            ]) {
                require(
                    typeof adapter[method] === 'function',
                    'publication_completion_adapter_missing'
                );
            }

            for (const method of [
                'deliverGalleyFile',
                'verifyGalleyFile'
            ]) {
                require(
                    typeof gateway[method] === 'function',
                    'publication_completion_gateway_missing'
                );
            }
        }

        // A ten-minute lease accommodates the bounded
        // preparation process and journal operations.
        const leaseSeconds = 600;

        const acquired = await repository.acquireLock(
            jobId, leaseSeconds
        );

        if (!acquired.acquired) {
            return Object.freeze({
                status: 'not_acquired',
                reason: acquired.reason
            });
        }

        const token = acquired.token;
        let job = acquired.job;

        async function renew() {
            require(
                await repository.renewLock(
                    jobId, token, leaseSeconds
                ),
                'publication_execution_lease_lost'
            );
        }

        async function advance(
            milestone,
            fields,
            evidence
        ) {
            await renew();

            const result =
                await repository.recordMilestone(
                    jobId,
                    token,
                    milestone,
                    fields,
                    evidence
                );

            require(
                result?.job &&
                String(result.job.id) === String(jobId) &&
                result.job.milestone === milestone,
                'publication_milestone_result_mismatch'
            );

            job = result.job;
        }

        function identity() {
            require(
                positiveId(job.remote_submission_id) &&
                positiveId(job.remote_publication_id),
                'invalid_remote_publication_identity'
            );

            return {
                remoteSubmissionId:
                    String(job.remote_submission_id),
                remotePublicationId:
                    String(job.remote_publication_id)
            };
        }

        try {
            require(
                String(job.id) === String(jobId) &&
                job.integration_type ===
                    adapter.integrationType &&
                milestones.includes(job.milestone),
                'publication_execution_identity_mismatch'
            );

            await renew();

            const security = await gateway.prepareJob({
                jobId,
                token,
                source
            });

            if ([
                'reviewer_approval_required',
                'administrative_review_required',
                'blocked'
            ].includes(security.status)) {
                return Object.freeze({
                    status: security.status,
                    jobId
                });
            }

            require(
                security.status === 'cleared' &&
                security.candidate,
                'publication_security_not_cleared'
            );

            if (job.milestone === 'package_prepared') {
                await renew();

                const created =
                    await adapter.createSubmission({
                        integrationIdentifier:
                            job.integration_identifier,
                        sectionId,
                        locale
                    });

                require(
                    created.integrationIdentifier ===
                        job.integration_identifier &&
                    positiveId(
                        created.remoteSubmissionId
                    ) &&
                    positiveId(
                        created.remotePublicationId
                    ),
                    'remote_submission_identity_mismatch'
                );

                await advance(
                    'submission_created',
                    {
                        remote_submission_id:
                            String(
                                created.remoteSubmissionId
                            ),
                        remote_publication_id:
                            String(
                                created.remotePublicationId
                            )
                    },
                    {
                        integrationIdentifier:
                            job.integration_identifier,
                        recovered:
                            created.recovered === true
                    }
                );
            }

            if (job.milestone === 'submission_created') {
                await renew();

                const expected = identity();

                const delivered =
                    await adapter.deliverMetadata({
                        ...expected,
                        locale,
                        metadata
                    });

                require(
                    delivered.verified === true &&
                    String(delivered.remoteSubmissionId) ===
                        expected.remoteSubmissionId &&
                    String(delivered.remotePublicationId) ===
                        expected.remotePublicationId,
                    'remote_metadata_not_verified'
                );

                await advance(
                    'metadata_uploaded',
                    {},
                    {
                        verified: true,
                        ...expected
                    }
                );
            }

            if (job.milestone === 'metadata_uploaded') {
                await renew();

                const delivered =
                    await gateway.deliverSubmissionFile({
                        jobId,
                        token,
                        adapter,
                        genreId
                    });

                require(
                    delivered.verified === true &&
                    positiveId(
                        delivered.remoteSubmissionFileId
                    ) &&
                    delivered.sha256 ===
                        security.candidate.sha256 &&
                    delivered.bytes ===
                        security.candidate.bytes,
                    'remote_submission_file_not_verified'
                );

                await advance(
                    'submission_file_uploaded',
                    {
                        remote_submission_file_id:
                            String(
                                delivered.remoteSubmissionFileId
                            )
                    },
                    {
                        verified: true,
                        sha256: delivered.sha256,
                        bytes: delivered.bytes,
                        remoteStorageFileId:
                            String(
                                delivered.remoteStorageFileId
                            )
                    }
                );
            }

            if (completion !== null) {
                const result = await completePublication({
                    repository,
                    gateway,
                    adapter,
                    jobId,
                    token,
                    candidate: security.candidate,
                    getJob: () => job,
                    renew,
                    advance,
                    contributors: completion.contributors,
                    locale,
                    userGroupId: completion.userGroupId,
                    genreId,
                    galleyLabel:
                        completion.galleyLabel || 'PDF',
                    remoteIssueId:
                        String(completion.remoteIssueId),
                    publishMode: completion.publishMode
                });

                if (result.status === 'scheduled') {
                    return result;
                }

                require(
                    result.status ===
                        'publication_readback_verified',
                    'publication_completion_not_verified'
                );

                await renew();

                const publicProof =
                    await verifyPublicPackage({
                        baseUrl: completion.baseUrl,
                        evidence: result.evidence
                    });

                require(
                    publicProof.verified === true &&
                    publicProof.sha256 ===
                        security.candidate.sha256 &&
                    publicProof.bytes ===
                        security.candidate.bytes,
                    'public_package_not_verified'
                );

                await renew();

                const confirmed =
                    await repository.confirmPublication(
                        jobId,
                        token,
                        {
                            ...result.evidence,
                            publicProof
                        }
                    );

                require(
                    confirmed?.confirmed === true &&
                    String(confirmed.job?.id) ===
                        String(jobId) &&
                    confirmed.job?.status === 'published' &&
                    confirmed.job?.milestone ===
                        'publication_verified',
                    'publication_confirmation_not_persisted'
                );

                return Object.freeze({
                    status: 'published',
                    jobId,
                    milestone: 'publication_verified',
                    evidence: result.evidence,
                    publicProof
                });
            }

            // Compatibility boundary for callers that
            // have not supplied completion configuration.
            await renew();

            await repository.suspendJob(
                jobId,
                token,
                {
                    status: 'retry_pending',
                    errorCode:
                        'editorial_progression_pending',
                    errorMessage:
                        'Awaiting editorial progression',
                    retrySeconds: 300
                }
            );

            return Object.freeze({
                status: 'editorial_progression_pending',
                jobId,
                milestone: job.milestone
            });

        } catch (error) {
            // Never claim that an interrupted remote
            // operation failed without reconciliation.
            //
            // Never repeat a transaction with an
            // uncertain commit outcome.
            const failure =
                classifyPublicationFailure(error);

            if (failure.action === 'preserve') {
                throw error;
            }

            try {
                const owned =
                    await repository.renewLock(
                        jobId, token, leaseSeconds
                    );

                if (owned) {
                    await repository.suspendJob(
                        jobId,
                        token,
                        failure.suspension
                    );
                }
            } catch {
                // Preserve the original error.
                // Lease expiry permits later recovery.
            }

            throw error;
        }
    }

    return Object.freeze({ execute });
}
