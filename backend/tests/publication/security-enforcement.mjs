import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
    normalizeClearance
} from '../../lib/publication/security-clearance.js';

import {
    requireDurableClearance,
    requireCandidateEvidence,
    requireConfirmedCandidate
} from '../../lib/publication/security-enforcement.js';

const stage = process.argv[2];

let checks = 0;

function check(condition, description) {
    assert.ok(condition, description);
    checks++;
    console.log('PASS:', description);
}

async function reject(operation, code) {
    await assert.rejects(
        operation,
        error => error.code === code
    );

    check(true, 'Rejected: ' + code);
}

function fixture(name) {
    const prepared = JSON.parse(
        fs.readFileSync(
            stage + '/clearance-' + name +
            '-evidence.json',
            'utf8'
        )
    );

    const job = {
        id: 123,
        package_sha256:
            prepared.report.original.sha256,
        package_bytes:
            prepared.report.original.bytes,
        remote_submission_id: '101',
        remote_publication_id: '102',
        remote_galley_id: '103',
        remote_issue_id: '104',
        remote_publication_url:
            'https://journal.example.org/article/view/101/version/102',
        remote_published_at:
            '2026-11-01 12:00:00'
    };

    const normalized = normalizeClearance(
        job, prepared
    );

    const clearance = {
        publication_job_id: job.id,
        ...normalized,
        approved_by_reviewer_id: null,
        approved_at: null
    };

    const evidence = {
        submissionId: job.remote_submission_id,
        publicationId: job.remote_publication_id,
        galleyId: job.remote_galley_id,
        issueId: job.remote_issue_id,
        publicationUrl: job.remote_publication_url,
        publishedAt: '2026-11-01T12:00:00Z',
        sha256: normalized.candidate_sha256,
        bytes: normalized.candidate_bytes,

        publicProofVersion: 1,

        publicProof: {
            verified: true,
            published: true,
            publicationUrl: job.remote_publication_url,
            downloadUrl:
                'https://journal.example.org/article/download/101/version/102/103',
            sha256: normalized.candidate_sha256,
            bytes: normalized.candidate_bytes
        }
    };

    const state = {
        clearances: [clearance],
        events: [{ event_data: evidence }]
    };

    const connection = {
        async execute(sql, params) {
            assert.deepEqual(params, [job.id]);
            assert.match(sql, /FOR UPDATE/);

            if (
                sql.includes(
                    'FROM publication_security_clearances'
                )
            ) {
                return [state.clearances];
            }

            if (
                sql.includes(
                    'FROM publication_job_events'
                )
            ) {
                assert.match(
                    sql,
                    /event_type = 'publication_confirmed'/
                );

                assert.match(
                    sql,
                    /milestone = 'publication_verified'/
                );

                return [state.events];
            }

            throw new Error('Unexpected SQL');
        }
    };

    return {
        job,
        clearance,
        evidence,
        state,
        connection
    };
}

const clean = fixture('clean');

const candidate = await requireDurableClearance(
    clean.connection,
    clean.job
);

check(
    candidate.sha256 === clean.job.package_sha256,
    'Clean publication candidate matches original'
);

check(
    requireCandidateEvidence(
        candidate, clean.evidence
    ),
    'Clean publication evidence accepted'
);

check(
    (await requireConfirmedCandidate(
        clean.connection, clean.job
    )).sha256 === candidate.sha256,
    'Durable clean publication confirmation accepted'
);

clean.state.clearances = [];

await reject(
    () => requireDurableClearance(
        clean.connection, clean.job
    ),
    'security_clearance_missing'
);

clean.state.clearances = [
    clean.clearance,
    clean.clearance
];

await reject(
    () => requireDurableClearance(
        clean.connection, clean.job
    ),
    'security_clearance_missing'
);

clean.state.clearances = [clean.clearance];

for (const status of [
    'blocked',
    'administrative_review_required',
    'reviewer_approval_required'
]) {
    clean.clearance.status = status;

    await reject(
        () => requireConfirmedCandidate(
            clean.connection, clean.job
        ),
        'publication_security_not_cleared'
    );
}

clean.clearance.status = 'clean_cleared';

clean.state.events = [];

await reject(
    () => requireConfirmedCandidate(
        clean.connection, clean.job
    ),
    'publication_confirmation_evidence_missing_or_duplicate'
);

clean.state.events = [
    { event_data: clean.evidence },
    { event_data: clean.evidence }
];

await reject(
    () => requireConfirmedCandidate(
        clean.connection, clean.job
    ),
    'publication_confirmation_evidence_missing_or_duplicate'
);

clean.state.events = [{
    event_data: JSON.stringify(clean.evidence)
}];

check(
    Boolean(await requireConfirmedCandidate(
        clean.connection, clean.job
    )),
    'Serialized database JSON evidence accepted'
);

for (const key of [
    'submissionId',
    'publicationId',
    'galleyId',
    'issueId',
    'publicationUrl'
]) {
    clean.state.events = [{
        event_data: {
            ...clean.evidence,
            [key]: 'incorrect'
        }
    }];

    await reject(
        () => requireConfirmedCandidate(
            clean.connection, clean.job
        ),
        'publication_confirmation_identity_mismatch'
    );
}

clean.state.events = [{
    event_data: {
        ...clean.evidence,
        sha256: '0'.repeat(64)
    }
}];

await reject(
    () => requireConfirmedCandidate(
        clean.connection, clean.job
    ),
    'published_candidate_checksum_mismatch'
);

clean.state.events = [{
    event_data: {
        ...clean.evidence,
        bytes: candidate.bytes + 1
    }
}];

await reject(
    () => requireConfirmedCandidate(
        clean.connection, clean.job
    ),
    'published_candidate_size_mismatch'
);

for (const publishedAt of [
    'invalid',
    '2099-01-01T00:00:00Z'
]) {
    clean.state.events = [{
        event_data: {
            ...clean.evidence,
            publishedAt
        }
    }];

    await reject(
        () => requireConfirmedCandidate(
            clean.connection, clean.job
        ),
        'invalid_confirmation_publication_date'
    );
}

for (const timestamp of [
    '2026-11-01 12:00:00',
    '2026-11-01 12:00:00.000000',
    new Date('2026-11-01T12:00:00Z')
]) {
    const f = fixture('clean');

    f.job.remote_published_at = timestamp;

    check(
        Boolean(await requireConfirmedCandidate(
            f.connection, f.job
        )),
        'Valid UTC publication timestamp accepted'
    );
}

for (const timestamp of [
    null,
    undefined,
    'invalid',
    '2026-11-01 11:59:00'
]) {
    const f = fixture('clean');

    f.job.remote_published_at = timestamp;

    await reject(
        () => requireConfirmedCandidate(
            f.connection, f.job
        ),
        'publication_confirmation_date_mismatch'
    );
}

const corrected = fixture('corrected');

await reject(
    () => requireConfirmedCandidate(
        corrected.connection, corrected.job
    ),
    'publication_security_not_cleared'
);

corrected.clearance.status = 'corrected_cleared';
corrected.clearance.approved_by_reviewer_id = 16;
corrected.clearance.approved_at = new Date();

const derivative = await requireConfirmedCandidate(
    corrected.connection,
    corrected.job
);

check(
    derivative.sha256 ===
        corrected.clearance.candidate_sha256,
    'Approved corrected publication confirmation accepted'
);

check(
    derivative.sha256 !==
        corrected.job.package_sha256,
    'Corrected candidate distinguished from original'
);

corrected.state.events = [{
    event_data: {
        ...corrected.evidence,
        sha256: corrected.job.package_sha256,
        bytes: corrected.job.package_bytes
    }
}];

await reject(
    () => requireConfirmedCandidate(
        corrected.connection, corrected.job
    ),
    'published_candidate_checksum_mismatch'
);

check(
    corrected.job.package_sha256 ===
        corrected.clearance.original_sha256,
    'Original package identity preserved'
);

corrected.clearance.approved_by_reviewer_id = null;

await reject(
    () => requireDurableClearance(
        corrected.connection, corrected.job
    ),
    'corrected_candidate_not_approved'
);

console.log(
    'Total security enforcement checks passed:',
    checks
);

console.log(
    'SECURITY ENFORCEMENT REGRESSION PASSED'
);
