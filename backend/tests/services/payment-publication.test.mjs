import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    requirePaymentPublication
} from '../../lib/settlement/publication-authorization.js';

function fixture() {
    const state = {
        contracts: [{
            id: '10',
            journal_id: '7',
            submission_id: '20',
            contract_status: 'active',
            escrow_locked: 1,
            review_outcome: 'acceptable'
        }],
        jobs: [{
            id: '30',
            contract_id: '10',
            journal_id: '7',
            submission_id: '20',
            status: 'published',
            milestone: 'publication_verified',
            remote_submission_id: '40',
            remote_publication_id: '41',
            remote_galley_id: '42',
            remote_galley_file_id: '43',
            remote_issue_id: '1',
            remote_publication_url:
                'https://journal.example.org/article/view/40/version/41',
            remote_published_at:
                '2026-12-01 00:00:00',
            publication_verified_at:
                '2026-12-01 12:00:00',
            package_sha256: 'a'.repeat(64),
            package_bytes: '1024'
        }],
        queries: [],
        proofs: []
    };

    const connection = {
        async query(sql, params) {
            state.queries.push({ sql, params });

            if (sql.includes(
                'FROM author_reviewer_contracts'
            )) {
                return [state.contracts];
            }

            if (sql.includes(
                'FROM publication_jobs'
            )) {
                return [state.jobs];
            }

            throw new Error('unexpected_query');
        }
    };

    const options = {
        connection,
        contractId: '10',
        async verifyCandidate(conn, job) {
            assert.equal(conn, connection);
            state.proofs.push(job);
        }
    };

    return {
        state,
        options,
        run: () => requirePaymentPublication(options)
    };
}

test('Verified publication authorizes new payment', async () => {
    const f = fixture();

    const result = await f.run();

    assert.equal(result.contractId, '10');
    assert.equal(result.publicationJobId, '30');

    assert.equal(f.state.proofs.length, 1);
    assert.equal(f.state.proofs[0].id, 30);
    assert.equal(f.state.proofs[0].package_bytes, 1024);
});

test('Unacceptable classification remains payable', async () => {
    const f = fixture();

    f.state.contracts[0].review_outcome = 'unacceptable';

    await f.run();

    assert.equal(f.state.proofs.length, 1);
});

test('Contract locked before publication job', async () => {
    const f = fixture();

    await f.run();

    assert.equal(f.state.queries.length, 2);

    assert.match(
        f.state.queries[0].sql,
        /author_reviewer_contracts[\s\S]*FOR UPDATE/
    );

    assert.match(
        f.state.queries[1].sql,
        /publication_jobs[\s\S]*FOR UPDATE/
    );
});

for (const [name, mutate, code] of [
    [
        'Invalid contract identity',
        f => f.options.contractId = '0',
        'invalid_payment_contract_identity'
    ],
    [
        'Missing contract',
        f => f.state.contracts = [],
        'payment_contract_missing'
    ],
    [
        'Duplicate contract',
        f => f.state.contracts.push(f.state.contracts[0]),
        'payment_contract_missing'
    ],
    [
        'Wrong contract identity',
        f => f.state.contracts[0].id = '99',
        'payment_contract_not_eligible'
    ],
    [
        'Fulfilled contract',
        f => f.state.contracts[0].contract_status = 'fulfilled',
        'payment_contract_not_eligible'
    ],
    [
        'Unreserved contract',
        f => f.state.contracts[0].escrow_locked = 0,
        'payment_contract_not_eligible'
    ],
    [
        'Incomplete review',
        f => f.state.contracts[0].review_outcome = null,
        'payment_contract_not_eligible'
    ],
    [
        'Missing publication job',
        f => f.state.jobs = [],
        'payment_publication_missing'
    ],
    [
        'Duplicate publication job',
        f => f.state.jobs.push(f.state.jobs[0]),
        'payment_publication_missing'
    ],
    [
        'Wrong publication contract',
        f => f.state.jobs[0].contract_id = '99',
        'payment_publication_identity_mismatch'
    ],
    [
        'Wrong publication journal',
        f => f.state.jobs[0].journal_id = '99',
        'payment_publication_identity_mismatch'
    ],
    [
        'Wrong publication submission',
        f => f.state.jobs[0].submission_id = '99',
        'payment_publication_identity_mismatch'
    ],
    [
        'Queued publication',
        f => f.state.jobs[0].status = 'queued',
        'payment_publication_not_verified'
    ],
    [
        'Settled publication',
        f => f.state.jobs[0].status = 'settled',
        'payment_publication_not_verified'
    ],
    [
        'Incorrect milestone',
        f => f.state.jobs[0].milestone = 'issue_assigned',
        'payment_publication_not_verified'
    ],
    [
        'Missing verification timestamp',
        f => f.state.jobs[0].publication_verified_at = null,
        'payment_publication_not_verified'
    ],
    [
        'Missing publication timestamp',
        f => f.state.jobs[0].remote_published_at = null,
        'payment_publication_not_verified'
    ],
    [
        'Missing remote galley',
        f => f.state.jobs[0].remote_galley_id = null,
        'payment_publication_remote_identity_missing'
    ],
    [
        'Invalid remote issue',
        f => f.state.jobs[0].remote_issue_id = '0',
        'payment_publication_remote_identity_missing'
    ],
    [
        'Invalid package checksum',
        f => f.state.jobs[0].package_sha256 = 'invalid',
        'payment_publication_package_invalid'
    ],
    [
        'Empty package',
        f => f.state.jobs[0].package_bytes = '0',
        'payment_publication_package_invalid'
    ],
    [
        'Oversized package',
        f => f.state.jobs[0].package_bytes = '33554433',
        'payment_publication_package_invalid'
    ],
    [
        'Unsafe job identity',
        f => f.state.jobs[0].id = '9007199254740993',
        'payment_publication_package_invalid'
    ],
    [
        'Insecure publication URL',
        f => f.state.jobs[0].remote_publication_url =
            'http://journal.example.org/article/40',
        'payment_publication_url_invalid'
    ],
    [
        'Publication URL with credentials',
        f => f.state.jobs[0].remote_publication_url =
            'https://user:password@journal.example.org/article/40',
        'payment_publication_url_invalid'
    ],
    [
        'Publication URL with query',
        f => f.state.jobs[0].remote_publication_url += '?token=1',
        'payment_publication_url_invalid'
    ]
]) {
    test(name + ' prevents payment', async () => {
        const f = fixture();

        mutate(f);

        await assert.rejects(
            f.run(),
            new RegExp(code)
        );

        assert.equal(f.state.proofs.length, 0);
    });
}

test('Failed durable evidence prevents payment', async () => {
    const f = fixture();

    f.options.verifyCandidate = async () => {
        throw new Error('injected_evidence_failure');
    };

    await assert.rejects(
        f.run(),
        /injected_evidence_failure/
    );
});

test('New execution gate precedes signer reservation', () => {
    const source = readFileSync(
        new URL(
            '../../lib/settlement/repository.js',
            import.meta.url
        ),
        'utf8'
    );

    const start = source.indexOf(
        'async function reserveExecutionPayment('
    );

    const end = source.indexOf(
        'async function reserveSigner(',
        start
    );

    const section = source.slice(start, end);

    assert.match(
        section,
        /if \(state\.action === "reserve"\) \{[\s\S]*?await requirePaymentPublication\([\s\S]*?\}\s*const reservation = await reserveSigner/
    );
});
