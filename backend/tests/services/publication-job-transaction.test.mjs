import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createPublicationRepository
} from '../../lib/publication/repository.js';

const input = Object.freeze({
    contractId: 101,
    journalId: 102,
    submissionId: 103,
    integrationType: 'ojs',
    integrationIdentifier:
        'ar-contract-101-submission-103-journal-102',
    packageSha256: 'a'.repeat(64),
    packageBytes: 15000
});

function fixture() {
    const state = {
        calls: [],
        contracts: [{
            id: 101,
            submission_id: 103,
            selected_journal_id: 102
        }],
        existing: [],
        job: {
            id: 104,
            contract_id: 101,
            journal_id: 102,
            ar_submission_id: 103,
            integration_type: 'ojs',
            integration_identifier:
                input.integrationIdentifier,
            package_sha256: input.packageSha256,
            package_bytes: input.packageBytes,
            status: 'queued',
            milestone: 'package_prepared'
        },
        failEvent: false
    };

    const db = {
        getConnection() {
            throw new Error(
                'Unexpected independent transaction'
            );
        }
    };

    const connection = {
        async execute(sql, params) {
            state.calls.push({ sql, params });

            if (
                sql.includes(
                    'FROM author_reviewer_contracts'
                )
            ) {
                assert.match(sql, /FOR UPDATE/);
                return [state.contracts];
            }

            if (
                sql.includes('FROM publication_jobs') &&
                sql.includes('contract_id = ?')
            ) {
                assert.match(sql, /FOR UPDATE/);
                return [state.existing];
            }

            if (
                sql.includes(
                    'INSERT INTO publication_job_events'
                )
            ) {
                if (state.failEvent) {
                    throw new Error(
                        'injected_event_failure'
                    );
                }

                return [{ affectedRows: 1 }];
            }

            if (
                sql.includes(
                    'INSERT INTO publication_jobs'
                )
            ) {
                return [{
                    insertId: 104,
                    affectedRows: 1
                }];
            }

            if (
                sql.includes(
                    'FROM publication_jobs WHERE id = ?'
                )
            ) {
                return [[state.job]];
            }

            throw new Error('Unexpected SQL: ' + sql);
        }
    };

    const repository =
        createPublicationRepository(db);

    return {
        state,
        connection,
        repository,
        create: (value = input) =>
            repository.createJobInTransaction(
                connection, value
            )
    };
}

test('Job and event use supplied transaction', async () => {
    const f = fixture();

    const result = await f.create();

    assert.equal(result.created, true);
    assert.equal(result.job.id, 104);
    assert.equal(f.state.calls.length, 5);

    const event = f.state.calls[3];

    assert.match(
        event.sql,
        /INSERT INTO publication_job_events/
    );

    assert.equal(event.params[0], 104);
    assert.equal(event.params[1], 'job_created');
    assert.equal(event.params[2], 'package_prepared');
});

test('Existing identical job recovered', async () => {
    const f = fixture();

    f.state.existing = [f.state.job];

    const result = await f.create();

    assert.equal(result.created, false);
    assert.equal(result.job.id, 104);
    assert.equal(f.state.calls.length, 2);
});

test('Missing contract rejected before insertion', async () => {
    const f = fixture();

    f.state.contracts = [];

    await assert.rejects(
        f.create(),
        /Publication contract not found/
    );

    assert.equal(f.state.calls.length, 1);
});

test('Wrong submission rejected', async () => {
    const f = fixture();

    f.state.contracts[0].submission_id = 999;

    await assert.rejects(
        f.create(),
        /does not match contract/
    );

    assert.equal(f.state.calls.length, 1);
});

test('Wrong journal rejected', async () => {
    const f = fixture();

    f.state.contracts[0].selected_journal_id = 999;

    await assert.rejects(
        f.create(),
        /does not match contract/
    );

    assert.equal(f.state.calls.length, 1);
});

for (const [field, value] of [
    ['journal_id', 999],
    ['ar_submission_id', 999],
    ['integration_type', 'other'],
    ['integration_identifier', 'different'],
    ['package_sha256', 'b'.repeat(64)],
    ['package_bytes', 15001]
]) {
    test(
        'Conflicting existing ' + field + ' rejected',
        async () => {
            const f = fixture();

            f.state.existing = [{
                ...f.state.job,
                [field]: value
            }];

            await assert.rejects(
                f.create(),
                /conflicting details/
            );

            assert.equal(f.state.calls.length, 2);
        }
    );
}

test('Event failure propagates to transaction owner', async () => {
    const f = fixture();

    f.state.failEvent = true;

    await assert.rejects(
        f.create(),
        /injected_event_failure/
    );

    assert.equal(f.state.calls.length, 4);
});

test('Invalid package rejected before SQL', async () => {
    const f = fixture();

    await assert.rejects(
        f.create({
            ...input,
            packageSha256: 'invalid'
        }),
        /Invalid package SHA-256/
    );

    assert.equal(f.state.calls.length, 0);
});

test('Missing transaction connection rejected', async () => {
    const f = fixture();

    await assert.rejects(
        f.repository.createJobInTransaction(
            null, input
        ),
        /transaction connection required/
    );
});
