import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

import {
    createSecurityRepository
} from '../../lib/publication/security-repository.js';

import {
    normalizeClearance
} from '../../lib/publication/security-clearance.js';

import {
    readClearedPackage
} from '../../lib/publication/read-cleared-package.js';

const stage = process.argv[2];

const load = name => JSON.parse(
    fs.readFileSync(
        stage + '/clearance-' + name + '-evidence.json',
        'utf8'
    )
);

const clean = load('clean');
const corrected = load('corrected');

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

function fixture(prepared) {
    let state = {
        job: {
            id: 123,
            contract_id: 456,
            package_sha256:
                prepared.report.original.sha256,
            package_bytes:
                prepared.report.original.bytes,
            status: 'running',
            milestone: 'package_prepared',
            lock_token: 'test-token',
            lock_expires_at: 'future',
            attempt_count: 1,
            last_error_code: null
        },
        contract: {
            id: 456,
            reviewer_id: 16,
            contract_status: 'active'
        },
        clearance: null,
        events: []
    };

    let fault = null;
    let expired = false;

    const result = affectedRows => [
        { affectedRows }
    ];

    const repository = {
        async withTransaction(operation) {
            const before = structuredClone(state);

            const connection = {
                async execute(sql, params) {
                    const query = sql
                        .replace(/\s+/g, ' ')
                        .trim();

                    if (
                        query.startsWith(
                            'SELECT contract_id FROM publication_jobs'
                        )
                    ) {
                        return [[{
                            contract_id: state.job.contract_id
                        }]];
                    }

                    if (
                        query.startsWith(
                            'SELECT id, reviewer_id, contract_status'
                        )
                    ) {
                        return [[state.contract]];
                    }

                    if (
                        query.startsWith(
                            'SELECT * FROM publication_jobs'
                        )
                    ) {
                        if (
                            query.includes('lock_token = ?') &&
                            (
                                expired ||
                                params[1] !== state.job.lock_token ||
                                state.job.status !== 'running'
                            )
                        ) {
                            return [[]];
                        }

                        return [[state.job]];
                    }

                    if (
                        query.startsWith(
                            'SELECT * FROM publication_security_clearances'
                        )
                    ) {
                        return [
                            state.clearance
                                ? [state.clearance]
                                : []
                        ];
                    }

                    if (
                        query.startsWith(
                            'INSERT INTO publication_security_clearances'
                        )
                    ) {
                        if (fault === 'insert') {
                            return result(0);
                        }

                        const keys = [
                            'publication_job_id',
                            'original_sha256',
                            'original_bytes',
                            'candidate_sha256',
                            'candidate_bytes',
                            'candidate_storage_path',
                            'policy_version',
                            'pipeline_version',
                            'status',
                            'antivirus_status',
                            'evidence_json'
                        ];

                        state.clearance =
                            Object.fromEntries(
                                keys.map(
                                    (key, i) => [key, params[i]]
                                )
                            );

                        state.clearance.approved_at = null;
                        state.clearance.approved_by_reviewer_id = null;

                        return result(1);
                    }

                    if (
                        query.startsWith(
                            "UPDATE publication_jobs SET status = 'blocked'"
                        )
                    ) {
                        if (fault === 'suspend') {
                            return result(0);
                        }

                        state.job.status = 'blocked';
                        state.job.last_error_code = params[0];
                        state.job.lock_token = null;
                        state.job.lock_expires_at = null;

                        return result(1);
                    }

                    if (
                        query.startsWith(
                            'UPDATE publication_security_clearances'
                        )
                    ) {
                        if (fault === 'approve') {
                            return result(0);
                        }

                        state.clearance.status =
                            'corrected_cleared';

                        state.clearance.approved_by_reviewer_id =
                            params[0];

                        state.clearance.approved_at =
                            new Date();

                        return result(1);
                    }

                    if (
                        query.startsWith(
                            "UPDATE publication_jobs SET status = 'queued'"
                        )
                    ) {
                        if (fault === 'resume') {
                            return result(0);
                        }

                        state.job.status = 'queued';
                        state.job.last_error_code = null;

                        return result(1);
                    }

                    if (
                        query.startsWith(
                            'INSERT INTO publication_job_events'
                        )
                    ) {
                        if (fault === 'event') {
                            return result(0);
                        }

                        state.events.push({
                            type: params[1],
                            data: JSON.parse(params[4])
                        });

                        return result(1);
                    }

                    throw new Error(
                        'Unexpected SQL: ' + query
                    );
                }
            };

            try {
                return await operation(connection);
            } catch (error) {
                state = before;
                throw error;
            }
        }
    };

    return {
        repo: createSecurityRepository(repository),
        state: () => state,
        fault: value => { fault = value; },
        expire: () => { expired = true; }
    };
}

const a = fixture(clean);

const created = await a.repo.recordClearance(
    123, 'test-token', clean
);

check(created.created, 'Clean clearance recorded');

check(
    a.state().clearance.status === 'clean_cleared',
    'Clean clearance persisted'
);

check(
    a.state().job.status === 'running',
    'Clean job continues automatically'
);

check(
    a.state().events.length === 1,
    'Clearance event recorded'
);

const replay = await a.repo.recordClearance(
    123, 'test-token', clean
);

check(!replay.created, 'Identical replay is idempotent');

check(
    a.state().events.length === 1,
    'Replay creates no duplicate event'
);

const candidate = await a.repo.getClearedCandidate(
    123, 'test-token'
);

const pdf = await readClearedPackage(candidate);

check(
    pdf.length === candidate.bytes,
    'Actual protected package byte count verified'
);

check(
    createHash('sha256').update(pdf).digest('hex') ===
        candidate.sha256,
    'Actual protected package checksum verified'
);

await reject(
    () => readClearedPackage({
        ...candidate,
        sha256: '0'.repeat(64)
    }),
    'candidate_checksum_mismatch'
);

await reject(
    () => readClearedPackage({
        ...candidate,
        bytes: candidate.bytes + 1
    }),
    'invalid_protected_candidate'
);

await reject(
    () => readClearedPackage({
        ...candidate,
        storagePath: '/tmp/substituted.pdf'
    }),
    'invalid_candidate_path'
);

await reject(
    () => a.repo.getClearedCandidate(
        123, 'wrong-token'
    ),
    'publication_lock_lost'
);

a.expire();

await reject(
    () => a.repo.getClearedCandidate(
        123, 'test-token'
    ),
    'publication_lock_lost'
);

const missing = fixture(clean);

await reject(
    () => missing.repo.getClearedCandidate(
        123, 'test-token'
    ),
    'security_clearance_missing'
);

for (const [fault, code] of [
    ['insert', 'security_clearance_insert_failed'],
    ['event', 'security_event_insert_failed']
]) {
    const f = fixture(clean);
    f.fault(fault);

    await reject(
        () => f.repo.recordClearance(
            123, 'test-token', clean
        ),
        code
    );

    check(
        f.state().clearance === null &&
        f.state().events.length === 0,
        fault + ': transaction rolled back'
    );
}

const b = fixture(corrected);

await b.repo.recordClearance(
    123, 'test-token', corrected
);

check(
    b.state().clearance.status ===
        'reviewer_approval_required',
    'Corrected package awaits approval'
);

check(
    b.state().job.status === 'blocked',
    'Corrected publication suspended'
);

check(
    b.state().job.lock_token === null,
    'Suspended job releases execution lock'
);

const derivative = corrected.report.candidate;

const approve = (
    reviewerId = 16,
    sha256 = derivative.sha256,
    bytes = derivative.bytes
) => b.repo.approveCorrectedCandidate(
    123, reviewerId, sha256, bytes
);

await reject(
    () => approve(17),
    'reviewer_approval_not_authorized'
);

await reject(
    () => approve(16, '0'.repeat(64)),
    'approval_candidate_mismatch'
);

await reject(
    () => approve(
        16, derivative.sha256, derivative.bytes + 1
    ),
    'approval_candidate_mismatch'
);

for (const [fault, code] of [
    ['approve', 'approval_update_failed'],
    ['resume', 'approval_resume_failed'],
    ['event', 'approval_event_failed']
]) {
    b.fault(fault);

    await reject(
        () => approve(),
        code
    );

    check(
        b.state().clearance.status ===
            'reviewer_approval_required' &&
        b.state().job.status === 'blocked' &&
        b.state().events.length === 1,
        fault + ': approval transaction rolled back'
    );
}

b.fault(null);

const approved = await approve();

check(
    approved.approved && approved.advanced,
    'Assigned reviewer approval recorded'
);

check(
    b.state().clearance.status === 'corrected_cleared',
    'Corrected clearance persisted'
);

check(
    b.state().job.status === 'queued',
    'Approved publication automatically requeued'
);

check(
    b.state().clearance.approved_by_reviewer_id === 16,
    'Approving reviewer identity preserved'
);

check(
    b.state().events.length === 2,
    'Approval event recorded exactly once'
);

const repeated = await approve();

check(
    repeated.approved && !repeated.advanced,
    'Approval replay is idempotent'
);

check(
    b.state().events.length === 2,
    'Approval replay creates no duplicate event'
);

// Simulate the next legitimate publication lease.
b.state().job.status = 'running';
b.state().job.lock_token = 'next-token';
b.state().job.lock_expires_at = 'future';

const released = await b.repo.getClearedCandidate(
    123, 'next-token'
);

const correctedPdf = await readClearedPackage(
    released
);

check(
    released.sha256 === derivative.sha256,
    'Approved derivative selected for delivery'
);

check(
    createHash('sha256')
        .update(correctedPdf)
        .digest('hex') === derivative.sha256,
    'Approved derivative bytes independently verified'
);

check(
    b.state().job.package_sha256 ===
        corrected.report.original.sha256,
    'Original publication identity remains immutable'
);

for (const status of [
    'blocked',
    'administrative_review_required'
]) {
    const evidence = structuredClone(clean);
    evidence.report.status = status;

    const f = fixture(evidence);

    await f.repo.recordClearance(
        123, 'test-token', evidence
    );

    check(
        f.state().job.status === 'blocked',
        status + ': publication suspended'
    );

    check(
        f.state().clearance.candidate_sha256 === null,
        status + ': no candidate released'
    );

    await reject(
        () => f.repo.approveCorrectedCandidate(
            123, 16,
            clean.report.original.sha256,
            clean.report.original.bytes
        ),
        'approval_candidate_mismatch'
    );
}

const failed = fixture(corrected);
failed.fault('suspend');

await reject(
    () => failed.repo.recordClearance(
        123, 'test-token', corrected
    ),
    'security_suspension_failed'
);

check(
    failed.state().clearance === null &&
    failed.state().job.status === 'running',
    'Failed suspension rolls back clearance'
);

console.log(
    'Total transactional security checks passed:',
    checks
);

console.log(
    'TRANSACTIONAL SECURITY REGRESSION PASSED'
);
