import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
    createSettlementRepository
} from '../../lib/settlement/repository.js';

import {
    normalizeClearance
} from '../../lib/publication/security-clearance.js';

const stage = process.argv[2] || (() => {
        const directory = process.env.AR_SECURITY_TEST_STAGE;
        if (!directory) {
            throw new Error(
                "AR_SECURITY_TEST_STAGE missing: run tests/run-backend-regressions.sh"
            );
        }
        return directory;
    })();

let passed = 0;

function check(condition, description) {
    assert.ok(condition, description);
    passed++;
    console.log('PASS:', description);
}

function fixture(kind = 'clean') {
    const prepared = JSON.parse(
        fs.readFileSync(
            stage + '/clearance-' + kind +
            '-evidence.json',
            'utf8'
        )
    );

    const wallet = '0x' + '1'.repeat(40);

    const job = {
        id: '123',
        journal_id: '7',
        submission_id: '10',
        status: 'published',
        milestone: 'publication_verified',
        remote_submission_id: '101',
        remote_publication_id: '201',
        remote_galley_id: '301',
        remote_galley_file_id: '401',
        remote_issue_id: '501',
        remote_publication_url:
            'https://journal.example.org/article/view/101/version/201',
        remote_published_at: '2026-11-01 12:00:00',
        publication_verified_at: '2026-11-01 12:01:00',
        package_sha256:
            prepared.report.original.sha256,
        package_bytes:
            String(prepared.report.original.bytes)
    };

    const normalized = normalizeClearance(
        {
            ...job,
            id: Number(job.id),
            package_bytes: Number(job.package_bytes)
        },
        prepared
    );

    const clearance = {
        publication_job_id: job.id,
        ...normalized,
        original_bytes: String(normalized.original_bytes),
        candidate_bytes: String(normalized.candidate_bytes),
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
        bytes: Number(normalized.candidate_bytes),

        publicProofVersion: 1,

        publicProof: {
            verified: true,
            published: true,
            publicationUrl: job.remote_publication_url,
            downloadUrl:
                'https://journal.example.org/article/download/101/version/201/301',
            sha256: normalized.candidate_sha256,
            bytes: Number(normalized.candidate_bytes)
        }
    };

    const state = {
        contracts: [{
            id: '6',
            journal_id: '7',
            submission_id: '10',
            contract_status: 'active',
            escrow_locked: 1,
            review_outcome: 'acceptable'
        }],

        obligations: [{
            id: '10',
            contract_id: '6',
            reviewer_journal_contract_id: '13',
            author_id: '14',
            reviewer_id: '16',
            journal_id: '7',
            chain_id: '11155111',
            author_wallet: wallet,
            escrow_address: wallet,
            contract_wei: '70000000000000000',
            ar_fee_wei: '1500000000000000',
            journal_basis_points: 1200,
            reviewer_wei: '60280000000000000',
            journal_wei: '8220000000000000',
            status: 'awaiting_publication',
            last_error_code: null,
            last_error_message: null
        }],

        payments: [
            {
                id: '1',
                obligation_id: '10',
                recipient_role: 'reviewer',
                recipient_wallet: wallet,
                amount_wei: '60280000000000000',
                payment_reason:
                    'reviewer_payment_contract_6',
                status: 'pending'
            },
            {
                id: '2',
                obligation_id: '10',
                recipient_role: 'journal',
                recipient_wallet: wallet,
                amount_wei: '8220000000000000',
                payment_reason:
                    'journal_payment_contract_6',
                status: 'pending'
            },
            {
                id: '3',
                obligation_id: '10',
                recipient_role: 'ar',
                recipient_wallet: wallet,
                amount_wei: '1500000000000000',
                payment_reason:
                    'ar_fee_contract_6',
                status: 'pending'
            }
        ],

        jobs: [job],
        clearances: [clearance],
        events: [{
            event_data: JSON.stringify(evidence)
        }]
    };

    const queries = [];
    let updates = 0;
    let affectedRows = 1;

    async function query(sql, params = []) {
        const q = sql.replace(/\s+/g, ' ').trim();

        queries.push({
            sql: q,
            params: structuredClone(params)
        });

        if (q.startsWith('SELECT')) {
            assert.match(q, /FOR UPDATE/);

            const tables = [
                ['author_reviewer_contracts', 'contracts', '6'],
                ['settlement_obligations', 'obligations', '6'],
                ['settlement_payments', 'payments', '10'],
                ['publication_jobs', 'jobs', '6'],
                ['publication_security_clearances',
                    'clearances', '123'],
                ['publication_job_events', 'events', '123']
            ];

            for (const [table, key, id] of tables) {
                if (q.includes('FROM ' + table)) {
                    assert.equal(String(params[0]), id);

                    if (key === 'events') {
                        assert.match(
                            q,
                            /event_type = 'publication_confirmed'/
                        );

                        assert.match(
                            q,
                            /milestone = 'publication_verified'/
                        );
                    }

                    return [structuredClone(state[key])];
                }
            }
        }

        if (
            q.startsWith('UPDATE settlement_obligations') &&
            q.includes("SET status = 'ready'")
        ) {
            assert.deepEqual(params, ['10']);

            if (affectedRows === 1) {
                assert.equal(
                    state.obligations[0].status,
                    'awaiting_publication'
                );

                state.obligations[0].status = 'ready';
                updates++;
            }

            return [{ affectedRows }];
        }

        throw new Error('Unexpected SQL: ' + q);
    }

    const connection = {
        query,
        execute: query
    };

    const repository = createSettlementRepository({
        query,
        execute: query,
        async getConnection() {
            return connection;
        }
    });

    return {
        state,
        evidence,
        queries,

        get updates() {
            return updates;
        },

        failUpdate() {
            affectedRows = 0;
        },

        approve() {
            state.clearances[0].status =
                'corrected_cleared';

            state.clearances[0].approved_by_reviewer_id =
                '16';

            state.clearances[0].approved_at =
                '2026-11-01T11:00:00Z';
        },

        async authorize() {
            return repository.authorizeSettlement(
                connection, '6'
            );
        }
    };
}

async function reject(f, pattern, description) {
    const before = structuredClone(f.state);
    const updates = f.updates;

    await assert.rejects(
        () => f.authorize(),
        pattern
    );

    assert.deepEqual(f.state, before);
    assert.equal(f.updates, updates);

    check(true, description);
}

const clean = fixture();

const result = await clean.authorize();

check(
    result.alreadyAuthorized === false &&
    result.obligationId === '10' &&
    result.publicationJobId === '123',
    'Clean verified publication authorizes settlement'
);

check(
    clean.state.obligations[0].status === 'ready',
    'Settlement obligation becomes ready'
);

check(
    Object.isFrozen(result),
    'Authorization result immutable'
);

check(
    clean.updates === 1,
    'Exactly one authorization update'
);

const replay = await clean.authorize();

check(
    replay.alreadyAuthorized === true &&
    clean.updates === 1,
    'Repeated authorization is idempotent'
);

check(
    clean.state.payments.every(
        payment => payment.status === 'pending'
    ),
    'Authorization does not execute payments'
);

const expectedOrder = [
    'author_reviewer_contracts',
    'settlement_obligations',
    'settlement_payments',
    'publication_jobs',
    'publication_security_clearances',
    'publication_job_events'
];

check(
    expectedOrder.every(
        (table, i) =>
            clean.queries[i].sql.includes('FROM ' + table)
    ),
    'Consistent authorization locking sequence'
);

const unacceptable = fixture();

unacceptable.state.contracts[0].review_outcome =
    'unacceptable';

await unacceptable.authorize();

check(
    unacceptable.state.obligations[0].status === 'ready',
    'Unacceptable review receives equal settlement treatment'
);

const corrected = fixture('corrected');

await reject(
    corrected,
    /publication_security_not_cleared/,
    'Unapproved correction cannot authorize settlement'
);

corrected.approve();

await corrected.authorize();

check(
    corrected.state.obligations[0].status === 'ready',
    'Approved corrected publication authorizes settlement'
);

check(
    corrected.state.jobs[0].package_sha256 !==
        corrected.evidence.sha256,
    'Original and corrected identities remain distinct'
);

for (const [table, field, value, pattern] of [
    ['contracts', 'contract_status', 'fulfilled',
        /contract_not_reserved/],
    ['contracts', 'escrow_locked', 0,
        /contract_not_reserved/],
    ['contracts', 'review_outcome', null,
        /review_not_completed/],
    ['obligations', 'journal_id', '8',
        /settlement_journal_mismatch/],
    ['obligations', 'status', 'settling',
        /invalid_authorization_state/],
    ['jobs', 'journal_id', '8',
        /publication_identity_mismatch/],
    ['jobs', 'submission_id', '11',
        /publication_identity_mismatch/],
    ['jobs', 'status', 'running',
        /publication_not_verified/],
    ['jobs', 'milestone', 'issue_assigned',
        /publication_not_verified/],
    ['jobs', 'publication_verified_at', null,
        /publication_not_verified/],
    ['jobs', 'remote_galley_file_id', null,
        /publication_not_verified/],
    ['jobs', 'package_bytes', '33554433',
        /invalid_publication_security_identity/],
    ['jobs', 'id', '9007199254740993',
        /invalid_publication_security_identity/],
    ['clearances', 'status', 'blocked',
        /publication_security_not_cleared/],
    ['clearances', 'status', 'administrative_review_required',
        /publication_security_not_cleared/],
    ['clearances', 'original_sha256', '0'.repeat(64),
        /security_clearance_identity_mismatch/],
    ['clearances', 'policy_version', 'unknown',
        /security_clearance_policy_mismatch/],
    ['clearances', 'antivirus_status', 'unknown',
        /security_clearance_policy_mismatch/]
]) {
    const f = fixture();

    f.state[table][0][field] = value;

    await reject(
        f,
        pattern,
        'Rejected invalid ' + table + '/' + field
    );
}

for (const [table, pattern] of [
    ['contracts', /contract_not_found/],
    ['obligations', /settlement_obligation_not_found/],
    ['payments', /settlement_payment_count_mismatch/],
    ['jobs', /publication_job_not_found/],
    ['clearances', /security_clearance_missing/],
    ['events',
        /publication_confirmation_evidence_missing_or_duplicate/]
]) {
    const f = fixture();

    f.state[table] = [];

    await reject(
        f,
        pattern,
        'Rejected missing ' + table
    );
}

for (const [field, value, pattern] of [
    ['sha256', '0'.repeat(64),
        /published_candidate_checksum_mismatch/],
    ['bytes', 1,
        /published_candidate_size_mismatch/],
    ['submissionId', '999',
        /publication_confirmation_identity_mismatch/],
    ['publicationId', '999',
        /publication_confirmation_identity_mismatch/],
    ['galleyId', '999',
        /publication_confirmation_identity_mismatch/],
    ['issueId', '999',
        /publication_confirmation_identity_mismatch/],
    ['publicationUrl', 'https://incorrect.example.org',
        /publication_confirmation_identity_mismatch/],
    ['publishedAt', '2099-01-01T00:00:00Z',
        /invalid_confirmation_publication_date/]
]) {
    const f = fixture();

    f.state.events[0].event_data = JSON.stringify({
        ...f.evidence,
        [field]: value
    });

    await reject(
        f,
        pattern,
        'Rejected inconsistent confirmation ' + field
    );
}

for (const [description, mutate, pattern] of [
    [
        'Missing public proof',
        evidence => delete evidence.publicProof,
        /publication_public_proof_missing/
    ],
    [
        'Missing proof version',
        evidence => delete evidence.publicProofVersion,
        /publication_public_proof_missing/
    ],
    [
        'Unsupported proof version',
        evidence => evidence.publicProofVersion = 2,
        /publication_public_proof_missing/
    ],
    [
        'Unverified public proof',
        evidence => evidence.publicProof.verified = false,
        /public_proof/
    ],
    [
        'Unpublished public proof',
        evidence => evidence.publicProof.published = false,
        /public_proof/
    ],
    [
        'Incorrect public package checksum',
        evidence => evidence.publicProof.sha256 =
            '0'.repeat(64),
        /public_proof/
    ],
    [
        'Incorrect public package size',
        evidence => evidence.publicProof.bytes += 1,
        /public_proof/
    ],
    [
        'Incorrect public download destination',
        evidence => evidence.publicProof.downloadUrl =
            'https://incorrect.example.org/article/download/101/version/201/301',
        /public_proof/
    ],
    [
        'Incorrect public galley identity',
        evidence => evidence.publicProof.downloadUrl =
            'https://journal.example.org/article/download/101/version/201/999',
        /public_proof/
    ],
    [
        'Inconsistent publication timestamp',
        evidence => evidence.publishedAt =
            '2026-11-01T11:59:00Z',
        /publication_confirmation_date_mismatch/
    ]
]) {
    const f = fixture();

    const evidence = structuredClone(f.evidence);

    mutate(evidence);

    f.state.events[0].event_data =
        JSON.stringify(evidence);

    await reject(
        f,
        pattern,
        description + ' rejected without financial writes'
    );
}

const duplicate = fixture();

duplicate.state.events.push(
    structuredClone(duplicate.state.events[0])
);

await reject(
    duplicate,
    /publication_confirmation_evidence_missing_or_duplicate/,
    'Duplicate publication confirmation rejected'
);

const wrongCandidate = fixture('corrected');

wrongCandidate.approve();

wrongCandidate.state.events[0].event_data =
    JSON.stringify({
        ...wrongCandidate.evidence,
        sha256: wrongCandidate.state.jobs[0].package_sha256,
        bytes: Number(
            wrongCandidate.state.jobs[0].package_bytes
        )
    });

await reject(
    wrongCandidate,
    /published_candidate_checksum_mismatch/,
    'Original PDF cannot substitute for approved derivative'
);

const revoked = fixture();

await revoked.authorize();

revoked.state.clearances = [];

await reject(
    revoked,
    /security_clearance_missing/,
    'Previously authorized obligation still requires clearance'
);

const failed = fixture();

failed.failUpdate();

await reject(
    failed,
    /settlement_authorization_failed/,
    'Zero affected rows cannot authorize settlement'
);

console.log(
    'ALL ' + passed +
    ' SETTLEMENT AUTHORIZATION TESTS PASSED'
);
