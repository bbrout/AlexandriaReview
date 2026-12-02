import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
    normalizeClearance,
    requireClearedCandidate,
    sameClearance
} from '../../lib/publication/security-clearance.js';

const stage = process.argv[2];

const clean = JSON.parse(
    fs.readFileSync(
        stage + '/clearance-clean-evidence.json',
        'utf8'
    )
);

const corrected = JSON.parse(
    fs.readFileSync(
        stage + '/clearance-corrected-evidence.json',
        'utf8'
    )
);

let checks = 0;

function check(condition, description) {
    assert.ok(condition, description);
    checks++;
    console.log('PASS:', description);
}

function reject(operation, code) {
    assert.throws(
        operation,
        error => error.code === code
    );

    check(true, 'Rejected: ' + code);
}

function jobFor(prepared) {
    return {
        id: 123,
        package_sha256:
            prepared.report.original.sha256,
        package_bytes:
            prepared.report.original.bytes
    };
}

function rowFor(job, normalized) {
    return {
        publication_job_id: job.id,
        ...normalized,
        approved_by_reviewer_id: null,
        approved_at: null
    };
}

const job = jobFor(clean);
const normalized = normalizeClearance(job, clean);
const row = rowFor(job, normalized);

check(
    normalized.status === 'clean_cleared',
    'Genuine clean evidence accepted'
);

check(
    normalized.original_sha256 ===
        normalized.candidate_sha256,
    'Clean package identity preserved'
);

check(
    normalized.original_bytes ===
        normalized.candidate_bytes,
    'Clean byte count preserved'
);

check(
    normalized.antivirus_status === 'deferred',
    'Antivirus limitation preserved'
);

const candidate = requireClearedCandidate(job, row);

check(
    candidate.sha256 === job.package_sha256,
    'Clean publication candidate released'
);

check(
    candidate.storagePath ===
        clean.report.candidate_path,
    'Released candidate bound to protected path'
);

check(
    sameClearance(row, normalized),
    'Identical clearance replay recognized'
);

check(
    !sameClearance(
        row,
        { ...normalized, status: 'blocked' }
    ),
    'Conflicting clearance distinguished'
);

reject(
    () => requireClearedCandidate(job, null),
    'security_clearance_missing'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, publication_job_id: 124 }
    ),
    'security_clearance_missing'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, original_sha256: '0'.repeat(64) }
    ),
    'security_clearance_identity_mismatch'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, original_bytes: 1 }
    ),
    'security_clearance_identity_mismatch'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, policy_version: 'obsolete' }
    ),
    'security_clearance_policy_mismatch'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, antivirus_status: 'passed' }
    ),
    'security_clearance_policy_mismatch'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, status: 'blocked' }
    ),
    'publication_security_not_cleared'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, candidate_sha256: 'invalid' }
    ),
    'invalid_cleared_candidate'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, candidate_sha256: '0'.repeat(64) }
    ),
    'persisted_candidate_evidence_mismatch'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, candidate_storage_path: '/tmp/other.pdf' }
    ),
    'persisted_candidate_evidence_mismatch'
);

reject(
    () => requireClearedCandidate(
        job,
        { ...row, approved_by_reviewer_id: 16 }
    ),
    'invalid_clean_release'
);

function modified(source, change) {
    const copy = structuredClone(source);
    change(copy);
    return copy;
}

reject(
    () => normalizeClearance(
        job,
        modified(clean, x => {
            x.publication_authorized = true;
        })
    ),
    'invalid_package_preparation'
);

reject(
    () => normalizeClearance(
        job,
        modified(clean, x => {
            x.report.publication_authorized = true;
        })
    ),
    'invalid_security_pipeline'
);

reject(
    () => normalizeClearance(
        job,
        modified(clean, x => {
            x.report.original.sha256 = '0'.repeat(64);
        })
    ),
    'security_original_identity_mismatch'
);

reject(
    () => normalizeClearance(
        job,
        modified(clean, x => {
            x.job = '/tmp/publication.invalid';
        })
    ),
    'invalid_security_workspace'
);

reject(
    () => normalizeClearance(
        job,
        modified(clean, x => {
            x.report.inspection.evidence_validated = false;
        })
    ),
    'invalid_structural_clearance_evidence'
);

reject(
    () => normalizeClearance(
        job,
        modified(clean, x => {
            x.report.candidate_path = '/tmp/other.pdf';
        })
    ),
    'invalid_clean_clearance'
);

for (const status of [
    'blocked',
    'administrative_review_required'
]) {
    const blocked = normalizeClearance(
        job,
        modified(clean, x => {
            x.report.status = status;
        })
    );

    check(
        blocked.status === status,
        status + ': outcome preserved'
    );

    check(
        blocked.candidate_sha256 === null &&
        blocked.candidate_storage_path === null,
        status + ': no candidate released'
    );

    reject(
        () => requireClearedCandidate(
            job,
            rowFor(job, blocked)
        ),
        'publication_security_not_cleared'
    );
}

const correctedJob = jobFor(corrected);

const pending = normalizeClearance(
    correctedJob, corrected
);

check(
    pending.status === 'reviewer_approval_required',
    'Genuine corrected evidence accepted'
);

check(
    pending.original_sha256 !== pending.candidate_sha256,
    'Original and corrected identities distinguished'
);

const pendingRow = rowFor(correctedJob, pending);

reject(
    () => requireClearedCandidate(
        correctedJob, pendingRow
    ),
    'publication_security_not_cleared'
);

reject(
    () => requireClearedCandidate(
        correctedJob,
        { ...pendingRow, status: 'corrected_cleared' }
    ),
    'corrected_candidate_not_approved'
);

const approved = {
    ...pendingRow,
    status: 'corrected_cleared',
    approved_by_reviewer_id: 16,
    approved_at: new Date()
};

check(
    requireClearedCandidate(
        correctedJob, approved
    ).sha256 === pending.candidate_sha256,
    'Approved corrected identity released'
);

reject(
    () => normalizeClearance(
        correctedJob,
        modified(corrected, x => {
            x.report.fidelity.evidence_validated = false;
        })
    ),
    'invalid_fidelity_evidence'
);

reject(
    () => normalizeClearance(
        correctedJob,
        modified(corrected, x => {
            x.report.fidelity.worker_report
                .rendered_pages_equal = false;
        })
    ),
    'incomplete_fidelity_evidence'
);

reject(
    () => normalizeClearance(
        correctedJob,
        modified(corrected, x => {
            x.report.correction.snapshot =
                '/tmp/substituted.pdf';
        })
    ),
    'invalid_corrected_candidate_path'
);

console.log(
    'Total security clearance checks passed:',
    checks
);

console.log('SECURITY CLEARANCE REGRESSION PASSED');
