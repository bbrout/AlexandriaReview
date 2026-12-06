import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
    MAX_DELIVERY_FAILURES,
    DELIVERY_FAILURE_CODE,
    deliveryFailurePolicy,
    readDeliveryFailureCount
} from '../../lib/publication/retry-policy.js';

test('Initial delivery failure permits retry', () => {
    const result = deliveryFailurePolicy(0);

    assert.equal(result.failureCount, 1);
    assert.equal(result.status, 'retry_pending');
    assert.equal(result.retrySeconds, 300);
    assert.equal(result.exhausted, false);
});

test('Second delivery failure permits final retry', () => {
    const result = deliveryFailurePolicy(1);

    assert.equal(result.failureCount, 2);
    assert.equal(result.status, 'retry_pending');
    assert.equal(result.retrySeconds, 900);
    assert.equal(result.exhausted, false);
});

test('Third delivery failure requires intervention', () => {
    const result = deliveryFailurePolicy(2);

    assert.equal(result.failureCount, 3);
    assert.equal(result.status, 'blocked');
    assert.equal(result.retrySeconds, null);
    assert.equal(result.exhausted, true);
});

test('Retry allowance is exactly three attempts', () => {
    assert.equal(MAX_DELIVERY_FAILURES, 3);
});

for (const value of [
    -1, 3, 4, 0.5, NaN, Infinity, '1', null
]) {
    test(
        'Invalid previous failure count: ' + String(value),
        () => {
            assert.throws(
                () => deliveryFailurePolicy(value),
                /invalid_publication_failure_count/
            );
        }
    );
}

function fixture(count) {
    const queries = [];

    return {
        queries,
        connection: {
            async execute(sql, params) {
                queries.push({ sql, params });

                return [[{
                    failure_count: count
                }]];
            }
        }
    };
}

for (const count of [0, 1, 2, 3, '0', '2']) {
    test(
        'Durable failure count: ' + String(count),
        async () => {
            const f = fixture(count);

            assert.equal(
                await readDeliveryFailureCount(
                    f.connection, 10
                ),
                Number(count)
            );

            assert.deepEqual(
                f.queries[0].params,
                [10, DELIVERY_FAILURE_CODE]
            );
        }
    );
}

for (const count of [
    -1, 'invalid', null, undefined, '9007199254740993'
]) {
    test(
        'Invalid durable history: ' + String(count),
        async () => {
            const f = fixture(count);

            await assert.rejects(
                readDeliveryFailureCount(
                    f.connection, 10
                ),
                /invalid_publication_failure_history/
            );
        }
    );
}

test('Ordinary lease acquisitions do not count', async () => {
    const f = fixture(0);

    await readDeliveryFailureCount(f.connection, 10);

    assert.doesNotMatch(
        f.queries[0].sql,
        /lock_acquired|attempt_count/
    );
});

test('Scheduled publication does not count', async () => {
    const f = fixture(0);

    await readDeliveryFailureCount(f.connection, 10);

    assert.doesNotMatch(
        f.queries[0].sql,
        /awaiting_publication/
    );
});

test('Only explicit delivery failures count', async () => {
    const f = fixture(0);

    await readDeliveryFailureCount(f.connection, 10);

    assert.match(
        f.queries[0].sql,
        /JSON_EXTRACT\(event_data, '\$\.errorCode'\)/
    );

    assert.equal(
        f.queries[0].params[1],
        'publication_delivery_failed'
    );
});

test('Invalid job identity rejected before query', async () => {
    const f = fixture(0);

    await assert.rejects(
        readDeliveryFailureCount(f.connection, 0),
        /invalid_publication_job_id/
    );

    assert.equal(f.queries.length, 0);
});

test('Repository counts failures under job lock', () => {
    const source = fs.readFileSync(
        new URL(
            '../../lib/publication/repository.js',
            import.meta.url
        ),
        'utf8'
    );

    const section = source.slice(
        source.indexOf('async function suspendJob('),
        source.indexOf('async function confirmPublication(')
    );

    const lock = section.indexOf(
        'await requireOwnedJob('
    );

    const count = section.indexOf(
        'await readDeliveryFailureCount('
    );

    const update = section.indexOf(
        'UPDATE publication_jobs'
    );

    const event = section.indexOf(
        'INSERT INTO publication_job_events'
    );

    assert.ok(lock >= 0);
    assert.ok(count > lock);
    assert.ok(update > count);
    assert.ok(event > update);
    assert.match(section, /return withTransaction/);
});

test('Escalation evidence is persisted', () => {
    const source = fs.readFileSync(
        new URL(
            '../../lib/publication/repository.js',
            import.meta.url
        ),
        'utf8'
    );

    assert.match(
        source,
        /deliveryFailureCount:\s*deliveryFailure\.failureCount/
    );

    assert.match(
        source,
        /escalationRequired:\s*deliveryFailure\.exhausted/
    );
});
