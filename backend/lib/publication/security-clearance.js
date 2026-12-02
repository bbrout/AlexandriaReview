import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const POLICY_VERSION =
    'ar-pdf-structural-v2';

export const PIPELINE_VERSION =
    'ar-pdf-security-pipeline-v1';

const MAX_BYTES = 32 * 1024 * 1024;

const BASE = '/var/lib/ar-pdf-security/jobs';

function require(condition, code) {
    if (!condition) {
        const error = new Error(code);
        error.code = code;
        throw error;
    }
}

function validIdentity(identity) {
    return identity &&
        typeof identity.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(identity.sha256) &&
        Number.isSafeInteger(identity.bytes) &&
        identity.bytes > 0 &&
        identity.bytes <= MAX_BYTES;
}

function sameIdentity(a, b) {
    return validIdentity(a) &&
        validIdentity(b) &&
        a.sha256 === b.sha256 &&
        a.bytes === b.bytes;
}

export function normalizeClearance(job, prepared) {
    require(
        prepared?.preparation_version ===
            'ar-package-preparation-v1' &&
        prepared.publication_authorized === false,
        'invalid_package_preparation'
    );

    const report = prepared.report;

    require(
        report?.pipeline_version === PIPELINE_VERSION &&
        report.publication_authorized === false,
        'invalid_security_pipeline'
    );

    const original = {
        sha256: job.package_sha256,
        bytes: Number(job.package_bytes)
    };

    require(
        sameIdentity(original, report.original),
        'security_original_identity_mismatch'
    );

    const workspace = prepared.job;

    require(
        typeof workspace === 'string' &&
        path.dirname(workspace) === BASE &&
        /^publication\.[A-Za-z0-9_-]+$/.test(
            path.basename(workspace)
        ),
        'invalid_security_workspace'
    );

    let status;
    let candidate = null;
    let candidatePath = null;

    const inspection = report.inspection;

    if (
        report.status === 'clean_pending_release' ||
        report.status === 'reviewer_approval_required'
    ) {
        require(
            inspection?.evidence_validated === true &&
            inspection.publication_authorized === false &&
            inspection.worker_report?.policy_version ===
                POLICY_VERSION &&
            inspection.worker_report?.antivirus ===
                'deferred' &&
            sameIdentity(
                inspection.input_identities?.original,
                original
            ),
            'invalid_structural_clearance_evidence'
        );

        require(
            validIdentity(report.candidate),
            'invalid_publication_candidate'
        );

        candidate = report.candidate;
        candidatePath = report.candidate_path;
    }

    switch (report.status) {
        case 'clean_pending_release':
            require(
                inspection.validation?.classification ===
                    'structural_pass' &&
                report.reviewer_approval_required === false &&
                sameIdentity(candidate, original) &&
                candidatePath ===
                    workspace + '/input/original.pdf',
                'invalid_clean_clearance'
            );

            status = 'clean_cleared';
            break;

        case 'reviewer_approval_required': {
            const correction = report.correction;
            const fidelity = report.fidelity;

            require(
                inspection.validation?.classification ===
                    'correction_required' &&
                report.reviewer_approval_required === true &&
                candidate.sha256 !== original.sha256 &&
                correction?.publication_authorized === false &&
                correction.validation?.evidence_validated === true &&
                correction.validation?.classification ===
                    'corrected_pending_fidelity' &&
                correction.validation?.reviewer_approval_required === true &&
                sameIdentity(
                    correction.validation.original,
                    original
                ) &&
                sameIdentity(
                    correction.validation.derivative,
                    candidate
                ),
                'invalid_correction_evidence'
            );

            require(
                fidelity?.evidence_validated === true &&
                fidelity.publication_authorized === false &&
                fidelity.validation?.classification ===
                    'fidelity_verified_pending_approval' &&
                sameIdentity(
                    fidelity.validation.original,
                    original
                ) &&
                sameIdentity(
                    fidelity.validation.derivative,
                    candidate
                ),
                'invalid_fidelity_evidence'
            );

            const worker = fidelity.worker_report;

            require(
                worker?.policy_version === POLICY_VERSION &&
                worker.antivirus === undefined &&
                worker.fidelity_version ===
                    'ar-pdf-fidelity-v2' &&
                worker.reviewer_approval_required === true &&
                [
                    'geometry_equal',
                    'font_inventory_equal',
                    'extracted_text_equal',
                    'rendered_pages_equal'
                ].every(key => worker[key] === true),
                'incomplete_fidelity_evidence'
            );

            require(
                typeof candidatePath === 'string' &&
                path.normalize(candidatePath) ===
                    candidatePath &&
                candidatePath.startsWith(
                    workspace + '/trusted/'
                ) &&
                path.basename(candidatePath) ===
                    candidate.sha256 + '.pdf' &&
                correction.snapshot === candidatePath,
                'invalid_corrected_candidate_path'
            );

            status = 'reviewer_approval_required';
            break;
        }

        case 'administrative_review_required':
            status = 'administrative_review_required';
            break;

        case 'blocked':
            status = 'blocked';
            break;

        default:
            require(false, 'unknown_security_outcome');
    }

    const evidence = JSON.stringify(prepared);

    require(
        Buffer.byteLength(evidence) <= 2 * 1024 * 1024,
        'security_evidence_too_large'
    );

    return Object.freeze({
        original_sha256: original.sha256,
        original_bytes: original.bytes,
        candidate_sha256: candidate?.sha256 ?? null,
        candidate_bytes: candidate?.bytes ?? null,
        candidate_storage_path: candidatePath,
        policy_version: POLICY_VERSION,
        pipeline_version: PIPELINE_VERSION,
        status,
        antivirus_status: 'deferred',
        evidence_json: evidence
    });
}

export function requireClearedCandidate(job, clearance) {
    require(
        clearance &&
        String(clearance.publication_job_id) ===
            String(job.id),
        'security_clearance_missing'
    );

    require(
        clearance.original_sha256 === job.package_sha256 &&
        String(clearance.original_bytes) ===
            String(job.package_bytes),
        'security_clearance_identity_mismatch'
    );

    require(
        clearance.policy_version === POLICY_VERSION &&
        clearance.pipeline_version === PIPELINE_VERSION &&
        clearance.antivirus_status === 'deferred',
        'security_clearance_policy_mismatch'
    );

    require(
        [
            'clean_cleared',
            'corrected_cleared'
        ].includes(clearance.status),
        'publication_security_not_cleared'
    );

    const candidate = {
        sha256: clearance.candidate_sha256,
        bytes: Number(clearance.candidate_bytes)
    };

    require(
        validIdentity(candidate),
        'invalid_cleared_candidate'
    );

    const evidence =
        typeof clearance.evidence_json === 'string'
            ? JSON.parse(clearance.evidence_json)
            : clearance.evidence_json;

    const normalized = normalizeClearance(job, evidence);

    for (const key of [
        'candidate_sha256',
        'candidate_bytes',
        'candidate_storage_path'
    ]) {
        require(
            String(normalized[key]) ===
                String(clearance[key]),
            'persisted_candidate_evidence_mismatch'
        );
    }

    if (clearance.status === 'clean_cleared') {
        require(
            normalized.status === 'clean_cleared' &&
            clearance.approved_by_reviewer_id === null &&
            clearance.approved_at === null,
            'invalid_clean_release'
        );
    } else {
        require(
            normalized.status ===
                'reviewer_approval_required' &&
            Number.isSafeInteger(
                Number(clearance.approved_by_reviewer_id)
            ) &&
            Number(clearance.approved_by_reviewer_id) > 0 &&
            clearance.approved_at &&
            Number.isFinite(
                new Date(clearance.approved_at).getTime()
            ),
            'corrected_candidate_not_approved'
        );
    }

    return Object.freeze({
        ...candidate,
        storagePath: clearance.candidate_storage_path
    });
}

export function sameClearance(existing, proposed) {
    for (const key of [
        'original_sha256',
        'original_bytes',
        'candidate_sha256',
        'candidate_bytes',
        'candidate_storage_path',
        'policy_version',
        'pipeline_version',
        'status',
        'antivirus_status'
    ]) {
        if (String(existing[key]) !== String(proposed[key])) {
            return false;
        }
    }

    const parse = value =>
        typeof value === 'string'
            ? JSON.parse(value)
            : value;

    return isDeepStrictEqual(
        parse(existing.evidence_json),
        parse(proposed.evidence_json)
    );
}
