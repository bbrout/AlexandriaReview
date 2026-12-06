import {
    progressEditorial
} from './editorial-progression.js';

function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

function validId(value) {
    return (
        typeof value === 'string' &&
        /^[1-9]\d*$/.test(value) &&
        Number.isSafeInteger(Number(value))
    );
}

export async function completePublication({
    repository,
    gateway,
    adapter,
    jobId,
    token,
    candidate,
    getJob,
    renew,
    advance,
    contributors,
    locale,
    userGroupId,
    genreId,
    galleyLabel = 'PDF',
    remoteIssueId,
    publishMode
} = {}) {
    require(
        validId(remoteIssueId) &&
        ['continuous', 'issue'].includes(publishMode),
        'publication_invalid_issue_configuration'
    );

    require(
        candidate &&
        /^[a-f0-9]{64}$/.test(candidate.sha256) &&
        Number.isSafeInteger(candidate.bytes) &&
        candidate.bytes > 0 &&
        candidate.bytes <= 32 * 1024 * 1024,
        'publication_invalid_candidate'
    );

    for (const method of [
        'deliverContributors',
        'verifyContributors',
        'createGalley',
        'assignIssue',
        'publishPublication',
        'verifyPublication'
    ]) {
        require(
            typeof adapter?.[method] === 'function',
            'publication_completion_adapter_missing'
        );
    }

    function identity() {
        const job = getJob();

        require(
            validId(job.remote_submission_id) &&
            validId(job.remote_publication_id),
            'publication_completion_identity_invalid'
        );

        return {
            integrationIdentifier:
                job.integration_identifier,
            remoteSubmissionId:
                job.remote_submission_id,
            remotePublicationId:
                job.remote_publication_id
        };
    }

    function galleyIdentity() {
        const job = getJob();

        require(
            validId(job.remote_galley_id),
            'publication_completion_galley_invalid'
        );

        return {
            ...identity(),
            remoteGalleyId: job.remote_galley_id
        };
    }

    function requireIdentity(result) {
        const expected = identity();

        require(
            result?.verified === true &&
            result.remoteSubmissionId ===
                expected.remoteSubmissionId &&
            result.remotePublicationId ===
                expected.remotePublicationId,
            'publication_completion_evidence_conflict'
        );
    }

    function requireChecksum(result) {
        requireIdentity(result);

        require(
            result.sha256 === candidate.sha256 &&
            result.bytes === candidate.bytes &&
            result.remoteGalleyId ===
                getJob().remote_galley_id,
            'publication_completion_checksum_conflict'
        );
    }

    const contributorInput = {
        ...identity(),
        contributors,
        locale,
        userGroupId
    };

    if ([
        'submission_file_uploaded',
        'submission_submitted'
    ].includes(getJob().milestone)) {
        await renew();

        const authors =
            await adapter.deliverContributors(
                contributorInput
            );

        requireIdentity(authors);

        require(
            authors.contributorCount ===
                contributors.length,
            'publication_contributors_incomplete'
        );

        const editorial = await progressEditorial({
            adapter,
            identity: identity(),
            candidate,
            originalSubmissionFileId:
                getJob().remote_submission_file_id,
            renew,

            async onSubmitted(evidence) {
                requireIdentity(evidence);

                if (
                    getJob().milestone ===
                        'submission_file_uploaded'
                ) {
                    await advance(
                        'submission_submitted',
                        {},
                        evidence
                    );
                }
            }
        });

        requireIdentity(editorial);

        require(
            editorial.stageId === 5 &&
            editorial.sha256 === candidate.sha256 &&
            editorial.bytes === candidate.bytes,
            'publication_production_not_verified'
        );

        await advance(
            'production_ready',
            {},
            editorial
        );
    }

    if (getJob().milestone === 'production_ready') {
        await renew();

        const galley = await adapter.createGalley({
            ...identity(),
            label: galleyLabel
        });

        require(
            galley.integrationIdentifier ===
                identity().integrationIdentifier &&
            galley.remotePublicationId ===
                identity().remotePublicationId &&
            validId(galley.remoteGalleyId),
            'publication_galley_creation_conflict'
        );

        await advance(
            'galley_created',
            {
                remote_galley_id:
                    galley.remoteGalleyId
            },
            galley
        );
    }

    if (getJob().milestone === 'galley_created') {
        await renew();

        const attached =
            await gateway.deliverGalleyFile({
                jobId,
                token,
                adapter,
                genreId
            });

        requireChecksum(attached);

        require(
            validId(attached.remoteGalleyFileId),
            'publication_galley_file_invalid'
        );

        await advance(
            'galley_attached',
            {
                remote_galley_file_id:
                    attached.remoteGalleyFileId
            },
            attached
        );
    }

    if (getJob().milestone === 'galley_attached') {
        await renew();

        const verified =
            await gateway.verifyGalleyFile({
                jobId,
                token,
                adapter
            });

        requireChecksum(verified);

        require(
            verified.remoteGalleyFileId ===
                getJob().remote_galley_file_id,
            'publication_galley_file_conflict'
        );

        await advance(
            'galley_verified',
            {},
            verified
        );
    }

    if (getJob().milestone === 'galley_verified') {
        await renew();

        const assigned = await adapter.assignIssue({
            ...identity(),
            remoteIssueId
        });

        requireIdentity(assigned);

        require(
            assigned.remoteIssueId === remoteIssueId,
            'publication_issue_assignment_conflict'
        );

        require(
            publishMode !== 'continuous' ||
            assigned.issuePublished === true,
            'publication_continuous_issue_unpublished'
        );

        await advance(
            'issue_assigned',
            {
                remote_issue_id: remoteIssueId
            },
            assigned
        );
    }

    require(
        getJob().milestone === 'issue_assigned' &&
        getJob().remote_issue_id === remoteIssueId,
        'publication_issue_milestone_conflict'
    );

    await renew();

    const authors =
        await adapter.verifyContributors(
            contributorInput
        );

    requireIdentity(authors);

    require(
        authors.contributorCount ===
            contributors.length,
        'publication_contributors_incomplete'
    );

    await renew();

    const checksum =
        await gateway.verifyGalleyFile({
            jobId,
            token,
            adapter
        });

    requireChecksum(checksum);

    require(
        checksum.remoteGalleyFileId ===
            getJob().remote_galley_file_id,
        'publication_final_file_conflict'
    );

    const publicationInput = {
        ...galleyIdentity(),
        remoteGalleyFileId:
            getJob().remote_galley_file_id,
        remoteIssueId,
        sha256: candidate.sha256,
        bytes: candidate.bytes,
        publishMode
    };

    await renew();

    const publication =
        await adapter.publishPublication(
            publicationInput
        );

    if (publication.scheduled === true) {
        require(
            publishMode === 'issue' &&
            publication.published === false &&
            publication.status === 5 &&
            publication.remoteIssueId === remoteIssueId,
            'publication_invalid_scheduled_state'
        );

        await renew();

        await repository.suspendJob(
            jobId,
            token,
            {
                status: 'scheduled',
                retrySeconds: 300
            }
        );

        return Object.freeze({
            status: 'scheduled',
            jobId,
            milestone: 'issue_assigned'
        });
    }

    require(
        publication.published === true,
        'publication_not_completed'
    );

    await renew();

    const verified =
        await adapter.verifyPublication(
            publicationInput
        );

    requireChecksum(verified);

    require(
        verified.published === true &&
        verified.remoteIssueId === remoteIssueId &&
        verified.remoteGalleyFileId ===
            getJob().remote_galley_file_id &&
        verified.issuePublished === true &&
        typeof verified.publishedAt === 'string' &&
        Number.isFinite(
            Date.parse(verified.publishedAt)
        ) &&
        Date.parse(verified.publishedAt) <= Date.now(),
        'publication_final_evidence_invalid'
    );

    const url = new URL(verified.publicationUrl);

    require(
        url.protocol === 'https:' &&
        !url.username &&
        !url.password,
        'publication_final_url_invalid'
    );

    // Return evidence without authorizing settlement.
    // Public accessibility must also be independently
    // verified before durable publication confirmation.

    return Object.freeze({
        status: 'publication_readback_verified',
        jobId,
        milestone: 'issue_assigned',
        evidence: Object.freeze({
            submissionId:
                verified.remoteSubmissionId,
            publicationId:
                verified.remotePublicationId,
            galleyId:
                verified.remoteGalleyId,
            issueId:
                verified.remoteIssueId,
            sha256: verified.sha256,
            bytes: verified.bytes,
            published: true,
            publishedAt: verified.publishedAt,
            publicationUrl: url.href
        })
    });
}
