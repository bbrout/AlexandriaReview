import test from 'node:test';
import assert from 'node:assert/strict';

import { fixture } from './repository-fixture.mjs';

import {
    DELIVERY_FAILURE_CODE
} from '../../lib/publication/retry-policy.js';

const failure = Object.freeze({
    status: 'retry_pending',
    errorCode: DELIVERY_FAILURE_CODE,
    errorMessage: 'Confirmed delivery failure',
    retrySeconds: 300
});

async function running() {
    const f = fixture();

    await f.create();

    const lock = await f.repository.acquireLock(1);

    assert.ok(lock.token);

    return {
        ...f,
        token: lock.token
    };
}

function deliveryEvents(f) {
    return f.state.events.filter(
        event =>
            event.event_data.errorCode ===
                DELIVERY_FAILURE_CODE
    );
}

async function fail(f, token = f.token) {
    return f.repository.suspendJob(
        1, token, failure
    );
}

async function nextAttempt(f) {
    const job = f.state.jobs[0];

    assert.ok(job.next_attempt_at !== null);

    f.state.now = job.next_attempt_at;

    const lock = await f.repository.acquireLock(1);

    assert.ok(lock.token);

    return lock.token;
}

test('First failure persists five-minute retry', async () => {
    const f = await running();

    const result = await fail(f);

    assert.equal(result.status, 'retry_pending');

    assert.equal(
        result.next_attempt_at,
        f.state.now + 300
    );

    assert.equal(result.lock_token, null);
    assert.equal(result.lock_expires_at, null);

    const events = deliveryEvents(f);

    assert.equal(events.length, 1);

    assert.equal(
        events[0].event_data.deliveryFailureCount,
        1
    );

    assert.equal(
        events[0].event_data.escalationRequired,
        false
    );
});

test('Second failure persists fifteen-minute retry', async () => {
    const f = await running();

    await fail(f);

    const token = await nextAttempt(f);

    const result = await fail(f, token);

    assert.equal(result.status, 'retry_pending');

    assert.equal(
        result.next_attempt_at,
        f.state.now + 900
    );

    const events = deliveryEvents(f);

    assert.equal(events.length, 2);

    assert.equal(
        events[1].event_data.deliveryFailureCount,
        2
    );
});

test('Third failure blocks and escalates', async () => {
    const f = await running();

    await fail(f);
    await fail(f, await nextAttempt(f));

    const result = await fail(
        f, await nextAttempt(f)
    );

    assert.equal(result.status, 'blocked');
    assert.equal(result.next_attempt_at, null);
    assert.equal(result.lock_token, null);
    assert.equal(result.lock_expires_at, null);

    const events = deliveryEvents(f);

    assert.equal(events.length, 3);

    assert.deepEqual(
        events.map(
            e => e.event_data.deliveryFailureCount
        ),
        [1, 2, 3]
    );

    assert.equal(
        events[2].event_type,
        'job_blocked'
    );

    assert.equal(
        events[2].event_data.escalationRequired,
        true
    );
});

test('Repeated suspension cannot count twice', async () => {
    const f = await running();

    await fail(f);

    const before = structuredClone(f.state);

    await assert.rejects(
        fail(f)
    );

    assert.deepEqual(f.state, before);
});

test('Incorrect lease cannot consume allowance', async () => {
    const f = await running();

    const before = structuredClone(f.state);

    await assert.rejects(
        fail(f, 'f'.repeat(64))
    );

    assert.deepEqual(f.state, before);
});

test('Expired lease cannot consume allowance', async () => {
    const f = await running();

    f.state.now =
        f.state.jobs[0].lock_expires_at + 1;

    const before = structuredClone(f.state);

    await assert.rejects(
        fail(f)
    );

    assert.deepEqual(f.state, before);
});

test('Crash recovery does not consume allowance', async () => {
    const f = await running();

    f.state.now =
        f.state.jobs[0].lock_expires_at + 1;

    const recovered =
        await f.repository.acquireLock(1);

    assert.ok(recovered.token);

    await fail(f, recovered.token);

    assert.equal(
        f.state.jobs[0].attempt_count,
        2
    );

    assert.equal(
        deliveryEvents(f).length,
        1
    );

    assert.equal(
        deliveryEvents(f)[0]
            .event_data.deliveryFailureCount,
        1
    );
});

test('Uncertain remote operation does not count', async () => {
    const f = await running();

    await f.repository.suspendJob(
        1,
        f.token,
        {
            status: 'retry_pending',
            errorCode:
                'publication_remote_outcome_unknown',
            errorMessage:
                'Remote operation requires reconciliation',
            retrySeconds: 300
        }
    );

    assert.equal(deliveryEvents(f).length, 0);

    await fail(f, await nextAttempt(f));

    assert.equal(
        deliveryEvents(f)[0]
            .event_data.deliveryFailureCount,
        1
    );
});

test('Failed event insertion rolls back suspension', async () => {
    const f = await running();

    const original = f.connection.execute;

    f.connection.execute = async (sql, params) => {
        if (
            sql.includes(
                'INSERT INTO publication_job_events'
            )
        ) {
            throw new Error('injected_event_failure');
        }

        return original(sql, params);
    };

    const before = structuredClone(f.state);

    await assert.rejects(
        fail(f),
        /injected_event_failure/
    );

    assert.deepEqual(f.state, before);

    f.connection.execute = original;

    await fail(f);

    assert.equal(deliveryEvents(f).length, 1);
});

test('Failure preserves immutable publication identity', async () => {
    const f = await running();

    const before = structuredClone(
        f.state.jobs[0]
    );

    await fail(f);
    await fail(f, await nextAttempt(f));
    await fail(f, await nextAttempt(f));

    const after = f.state.jobs[0];

    for (const key of [
        'id',
        'contract_id',
        'journal_id',
        'ar_submission_id',
        'integration_identifier',
        'package_sha256',
        'package_bytes',
        'milestone',
        'remote_submission_id',
        'remote_publication_id',
        'remote_galley_id'
    ]) {
        assert.equal(after[key], before[key]);
    }
});
