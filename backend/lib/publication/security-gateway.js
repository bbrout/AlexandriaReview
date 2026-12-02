import { createHash } from 'node:crypto';

import {
    preparePublicationPackage
} from './prepare-publication-package.js';

import {
    readClearedPackage
} from './read-cleared-package.js';

import {
    requireCandidateEvidence
} from './security-enforcement.js';

function require(condition, code) {
    if (!condition) {
        const error = new Error(code);
        error.code = code;
        throw error;
    }
}

function sameCandidate(a, b) {
    return (
        a.sha256 === b.sha256 &&
        a.bytes === b.bytes &&
        a.storagePath === b.storagePath
    );
}

export function createPublicationSecurityGateway({
    securityRepository,
    prepare = preparePublicationPackage,
    readPackage = readClearedPackage
} = {}) {
    require(
        typeof securityRepository?.getPreparationState ===
            'function' &&
        typeof securityRepository?.recordClearance ===
            'function' &&
        typeof securityRepository?.getClearedCandidate ===
            'function',
        'security_repository_required'
    );

    require(
        typeof prepare === 'function' &&
        typeof readPackage === 'function',
        'invalid_security_gateway_dependencies'
    );

    async function prepareJob({
        jobId,
        token,
        source
    } = {}) {
        require(
            Number.isSafeInteger(jobId) &&
            jobId > 0 &&
            typeof token === 'string' &&
            token.length > 0,
            'invalid_security_job_request'
        );

        const state =
            await securityRepository.getPreparationState(
                jobId, token
            );

        require(
            String(state.job.id) === String(jobId),
            'security_gateway_job_mismatch'
        );

        if (state.candidate) {
            return Object.freeze({
                status: 'cleared',
                reused: true,
                candidate: state.candidate
            });
        }

        const prepared = await prepare({
            source,
            sha256: state.job.package_sha256,
            bytes: state.job.package_bytes
        });

        const recorded =
            await securityRepository.recordClearance(
                jobId,
                token,
                prepared
            );

        const status = recorded.clearance?.status;

        if ([
            'reviewer_approval_required',
            'administrative_review_required',
            'blocked'
        ].includes(status)) {
            return Object.freeze({
                status,
                reused: !recorded.created,
                candidate: null
            });
        }

        require(
            status === 'clean_cleared',
            'unexpected_security_clearance_status'
        );

        const candidate =
            await securityRepository.getClearedCandidate(
                jobId, token
            );

        return Object.freeze({
            status: 'cleared',
            reused: !recorded.created,
            candidate
        });
    }

    async function loadPackage({
        jobId,
        token
    } = {}) {
        require(
            Number.isSafeInteger(jobId) &&
            jobId > 0 &&
            typeof token === 'string' &&
            token.length > 0,
            'invalid_security_job_request'
        );

        const candidate =
            await securityRepository.getClearedCandidate(
                jobId, token
            );

        const pdf = await readPackage(candidate);

        require(
            Buffer.isBuffer(pdf) &&
            pdf.length === candidate.bytes,
            'invalid_cleared_package_buffer'
        );

        require(
            pdf.subarray(0, 5).equals(
                Buffer.from('%PDF-')
            ),
            'invalid_cleared_package_header'
        );

        require(
            createHash('sha256')
                .update(pdf)
                .digest('hex') === candidate.sha256,
            'cleared_package_checksum_mismatch'
        );

        // Recheck the lease and clearance after filesystem I/O.
        const current =
            await securityRepository.getClearedCandidate(
                jobId, token
            );

        require(
            sameCandidate(candidate, current),
            'security_candidate_changed'
        );

        return Object.freeze({
            candidate: current,
            pdf
        });
    }

    async function deliverSubmissionFile({
        jobId,
        token,
        adapter,
        genreId
    } = {}) {
        require(
            typeof adapter?.attachSubmissionFile ===
                'function',
            'publication_adapter_required'
        );

        const state =
            await securityRepository.getPreparationState(
                jobId, token
            );

        const job = state.job;

        require(
            String(job.id) === String(jobId) &&
            job.milestone === 'metadata_uploaded',
            'security_delivery_out_of_sequence'
        );

        require(
            state.candidate,
            'publication_security_not_cleared'
        );

        require(
            typeof job.integration_identifier === 'string' &&
            job.integration_identifier.length > 0 &&
            job.remote_submission_id &&
            job.remote_publication_id,
            'incomplete_remote_publication_identity'
        );

        const { candidate, pdf } =
            await loadPackage({ jobId, token });

        require(
            sameCandidate(state.candidate, candidate),
            'security_candidate_changed'
        );

        const result = await adapter.attachSubmissionFile({
            integrationIdentifier:
                job.integration_identifier,
            remoteSubmissionId:
                job.remote_submission_id,
            remotePublicationId:
                job.remote_publication_id,
            sha256: candidate.sha256,
            bytes: candidate.bytes,
            pdf,
            genreId
        });

        require(
            result?.verified === true,
            'remote_package_not_verified'
        );

        requireCandidateEvidence(candidate, result);

        require(
            String(result.remoteSubmissionId) ===
                String(job.remote_submission_id) &&
            String(result.remotePublicationId) ===
                String(job.remote_publication_id) &&
            result.remoteSubmissionFileId &&
            result.remoteStorageFileId,
            'remote_package_identity_mismatch'
        );

        const current =
            await securityRepository.getPreparationState(
                jobId, token
            );

        require(
            current.job.milestone === 'metadata_uploaded' &&
            String(current.job.id) === String(jobId) &&
            current.job.integration_identifier ===
                job.integration_identifier &&
            String(current.job.remote_submission_id) ===
                String(job.remote_submission_id) &&
            String(current.job.remote_publication_id) ===
                String(job.remote_publication_id) &&
            current.candidate &&
            sameCandidate(candidate, current.candidate),
            'publication_delivery_state_changed'
        );

        return Object.freeze({
            ...result,
            verified: true
        });
    }


    function galleyIdentity(job) {
        const validId = value =>
            /^[1-9]\d*$/.test(String(value)) &&
            Number.isSafeInteger(Number(value));

        require(
            typeof job.integration_identifier === 'string' &&
            /^[A-Za-z0-9._:-]{1,128}$/.test(
                job.integration_identifier
            ) &&
            validId(job.remote_submission_id) &&
            validId(job.remote_publication_id) &&
            validId(job.remote_galley_id),
            'incomplete_remote_galley_identity'
        );

        return Object.freeze({
            integrationIdentifier:
                job.integration_identifier,
            remoteSubmissionId:
                String(job.remote_submission_id),
            remotePublicationId:
                String(job.remote_publication_id),
            remoteGalleyId:
                String(job.remote_galley_id)
        });
    }

    function requireGalleyEvidence(
        identity,
        candidate,
        result,
        expectedFileId = null
    ) {
        require(
            result?.verified === true,
            'remote_galley_not_verified'
        );

        requireCandidateEvidence(candidate, result);

        require(
            result.integrationIdentifier ===
                identity.integrationIdentifier &&
            String(result.remoteSubmissionId) ===
                identity.remoteSubmissionId &&
            String(result.remotePublicationId) ===
                identity.remotePublicationId &&
            String(result.remoteGalleyId) ===
                identity.remoteGalleyId &&
            /^[1-9]\d*$/.test(
                String(result.remoteGalleyFileId)
            ) &&
            Number.isSafeInteger(
                Number(result.remoteGalleyFileId)
            ) &&
            /^[1-9]\d*$/.test(
                String(result.remoteStorageFileId)
            ) &&
            Number.isSafeInteger(
                Number(result.remoteStorageFileId)
            ),
            'remote_galley_identity_mismatch'
        );

        if (expectedFileId !== null) {
            require(
                String(result.remoteGalleyFileId) ===
                    String(expectedFileId),
                'remote_galley_file_identity_mismatch'
            );
        }
    }

    async function galleyState(
        jobId,
        token,
        allowedMilestones
    ) {
        require(
            Number.isSafeInteger(jobId) &&
            jobId > 0 &&
            typeof token === 'string' &&
            token.length > 0,
            'invalid_security_job_request'
        );

        const state =
            await securityRepository.getPreparationState(
                jobId, token
            );

        require(
            String(state.job.id) === String(jobId) &&
            allowedMilestones.includes(
                state.job.milestone
            ),
            'security_galley_out_of_sequence'
        );

        require(
            state.candidate,
            'publication_security_not_cleared'
        );

        return state;
    }

    async function recheckGalleyState(
        jobId,
        token,
        previous
    ) {
        const current = await galleyState(
            jobId,
            token,
            [previous.job.milestone]
        );

        const a = galleyIdentity(previous.job);
        const b = galleyIdentity(current.job);

        require(
            Object.keys(a).every(
                key => a[key] === b[key]
            ) &&
            String(previous.job.remote_galley_file_id) ===
                String(current.job.remote_galley_file_id) &&
            sameCandidate(
                previous.candidate,
                current.candidate
            ),
            'publication_galley_state_changed'
        );

        return current;
    }

    async function deliverGalleyFile({
        jobId,
        token,
        adapter,
        genreId
    } = {}) {
        require(
            typeof adapter?.attachGalleyPdf ===
                'function',
            'publication_galley_adapter_required'
        );

        const state = await galleyState(
            jobId,
            token,
            ['galley_created']
        );

        const identity = galleyIdentity(state.job);

        const { candidate, pdf } =
            await loadPackage({ jobId, token });

        require(
            sameCandidate(state.candidate, candidate),
            'security_candidate_changed'
        );

        await recheckGalleyState(
            jobId, token, state
        );

        const result = await adapter.attachGalleyPdf({
            ...identity,
            sha256: candidate.sha256,
            bytes: candidate.bytes,
            pdf,
            genreId
        });

        requireGalleyEvidence(
            identity,
            candidate,
            result
        );

        await recheckGalleyState(
            jobId, token, state
        );

        return Object.freeze({
            ...result,
            verified: true
        });
    }

    async function verifyGalleyFile({
        jobId,
        token,
        adapter
    } = {}) {
        require(
            typeof adapter?.readGalleyChecksum ===
                'function',
            'publication_galley_adapter_required'
        );

        const state = await galleyState(
            jobId,
            token,
            [
                'galley_attached',
                'galley_verified',
                'issue_assigned'
            ]
        );

        const identity = galleyIdentity(state.job);

        const expectedFileId =
            state.job.remote_galley_file_id;

        require(
            /^[1-9]\d*$/.test(
                String(expectedFileId)
            ) &&
            Number.isSafeInteger(
                Number(expectedFileId)
            ),
            'missing_recorded_galley_file_identity'
        );

        const result =
            await adapter.readGalleyChecksum({
                ...identity,
                sha256: state.candidate.sha256,
                bytes: state.candidate.bytes
            });

        requireGalleyEvidence(
            identity,
            state.candidate,
            result,
            expectedFileId
        );

        await recheckGalleyState(
            jobId, token, state
        );

        return Object.freeze({
            ...result,
            verified: true
        });
    }

    return Object.freeze({
        prepareJob,
        loadPackage,
        deliverSubmissionFile,
        deliverGalleyFile,
        verifyGalleyFile
    });
}
