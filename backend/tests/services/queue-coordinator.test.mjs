import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createQueueCoordinator
} from '../../lib/services/queue-coordinator.js';

function fixture(options = {}) {
    const state = {
        jobs: [{
            id: 1,
            contract_id: 10,
            status: 'queued',
            milestone: 'package_prepared'
        }],
        calls: [],
        errors: []
    };

    const db = {
        async execute(sql, params) {
            if (sql.includes('WHERE id = ?')) {
                return [
                    state.jobs.filter(
                        job => job.id === params[0]
                    ).map(job => ({ ...job }))
                ];
            }

            const [
                publicationEnabled,
                settlementEnabled,
                cursor,
                limit
            ] = params;

            state.selectionSql = sql;

            return [
                state.jobs
                    .filter(job => {
                        if (job.status === 'published') {
                            return settlementEnabled &&
                                job.milestone ===
                                    'publication_verified';
                        }

                        return publicationEnabled &&
                            [
                                'queued',
                                'retry_pending',
                                'scheduled',
                                'running'
                            ].includes(job.status) &&
                            !job.lockActive &&
                            !job.retryInFuture;
                    })
                    .sort((a, b) =>
                        Number(a.id <= cursor) -
                        Number(b.id <= cursor) ||
                        a.id - b.id
                    )
                    .slice(0, limit)
                    .map(job => ({ id: job.id }))
            ];
        }
    };

    const publicationService = {
        async advance(id) {
            state.calls.push(['publication', id]);

            const job = state.jobs.find(
                value => value.id === id
            );

            job.status = 'published';
            job.milestone = 'publication_verified';

            return { status: 'published' };
        }
    };

    const settlementService = {
        async advance(id) {
            state.calls.push(['settlement', id]);

            return { action: 'settlement_progress' };
        }
    };

    const coordinator = createQueueCoordinator({
        db,
        publicationService,
        settlementService,
        onError: error => state.errors.push(error),
        ...options
    });

    return {
        state,
        coordinator,
        publicationService,
        settlementService
    };
}

test('Publication disabled by default', async () => {
    const f = fixture();

    const result = await f.coordinator.advanceJob(1);

    assert.equal(result.action, 'publication_disabled');
    assert.deepEqual(f.state.calls, []);
});

test('Settlement disabled by default', async () => {
    const f = fixture();

    f.state.jobs[0].status = 'published';
    f.state.jobs[0].milestone = 'publication_verified';

    const result = await f.coordinator.advanceJob(1);

    assert.equal(result.action, 'settlement_disabled');
    assert.deepEqual(f.state.calls, []);
});

test('Queued job advances publication only', async () => {
    const f = fixture({
        enablePublication: true,
        enableSettlement: true
    });

    const result = await f.coordinator.advanceJob(1);

    assert.equal(result.action, 'publication_step');

    assert.deepEqual(f.state.calls, [
        ['publication', 1]
    ]);
});

test('Settlement follows durable publication on next pass', async () => {
    const f = fixture({
        enablePublication: true,
        enableSettlement: true
    });

    await f.coordinator.runOnce();
    await f.coordinator.runOnce();

    assert.deepEqual(f.state.calls, [
        ['publication', 1],
        ['publication', 1],
        ['settlement', 10]
    ]);
});

test('Published status without verified milestone rejected', async () => {
    const f = fixture({
        enableSettlement: true
    });

    f.state.jobs[0].status = 'published';

    await assert.rejects(
        f.coordinator.advanceJob(1),
        { code: 'queue_publication_not_verified' }
    );

    assert.deepEqual(f.state.calls, []);
});

test('Settled job cannot trigger another payment', async () => {
    const f = fixture({
        enablePublication: true,
        enableSettlement: true
    });

    f.state.jobs[0].status = 'settled';

    const result = await f.coordinator.advanceJob(1);

    assert.equal(result.action, 'already_settled');
    assert.deepEqual(f.state.calls, []);
});

test('Blocked job cannot trigger publication or payment', async () => {
    const f = fixture({
        enablePublication: true,
        enableSettlement: true
    });

    f.state.jobs[0].status = 'blocked';

    const result = await f.coordinator.advanceJob(1);

    assert.equal(result.action, 'blocked');
    assert.deepEqual(f.state.calls, []);
});

test('Invalid job identity rejected', async () => {
    const f = fixture();

    await assert.rejects(
        f.coordinator.advanceJob('1.5'),
        { code: 'invalid_queue_identity' }
    );
});

test('Missing job rejected', async () => {
    const f = fixture();

    await assert.rejects(
        f.coordinator.advanceJob(999),
        { code: 'queue_job_missing' }
    );
});

test('Invalid status rejected', async () => {
    const f = fixture();

    f.state.jobs[0].status = 'unknown';

    await assert.rejects(
        f.coordinator.advanceJob(1),
        { code: 'invalid_queue_job_status' }
    );
});

test('One failed job does not stop remaining jobs', async () => {
    const f = fixture({
        enablePublication: true
    });

    const advance = f.publicationService.advance;

    f.publicationService.advance = async id => {
        if (id === 1) {
            throw new Error('injected_publication_failure');
        }

        return advance(id);
    };

    f.state.jobs.push({
        id: 2,
        contract_id: 20,
        status: 'queued',
        milestone: 'package_prepared'
    });

    const result = await f.coordinator.runOnce();

    assert.equal(result.examined, 2);
    assert.equal(result.results[0].action, 'error');
    assert.equal(
        result.results[1].action,
        'publication_step'
    );

    assert.equal(f.state.errors.length, 1);
});

test('Queue batch size enforced', async () => {
    const f = fixture({
        batchSize: 1,
        enablePublication: true
    });

    f.state.jobs.push({
        id: 2,
        contract_id: 20,
        status: 'queued'
    });

    const result = await f.coordinator.runOnce();

    assert.equal(result.examined, 1);
});

test('Invalid batch size rejected', () => {
    assert.throws(
        () => fixture({ batchSize: 0 }),
        { code: 'invalid_queue_batch_size' }
    );
});

test('Overlapping queue passes prevented', async () => {
    let release;

    const waiting = new Promise(resolve => {
        release = resolve;
    });

    const f = fixture({
        enablePublication: true,
        publicationService: {
            async advance() {
                await waiting;
                return { status: 'running' };
            }
        }
    });

    const first = f.coordinator.runOnce();

    try {
        const second = await f.coordinator.runOnce();

        assert.equal(second.skipped, true);
        assert.equal(
            second.reason,
            'queue_pass_already_running'
        );
    } finally {
        release();
        await first;
    }
});

test('Changed contract identity blocks settlement', async () => {
    const f = fixture({
        enableSettlement: true
    });

    f.state.jobs[0].status = 'published';
    f.state.jobs[0].milestone = 'publication_verified';

    f.publicationService.advance = async () => {
        f.state.jobs[0].contract_id = 99;
    };

    await assert.rejects(
        f.coordinator.advanceJob(1),
        { code: 'queue_contract_identity_changed' }
    );

    assert.deepEqual(f.state.calls, []);
});

test('Publication state regression blocks settlement', async () => {
    const f = fixture({
        enableSettlement: true
    });

    f.state.jobs[0].status = 'published';
    f.state.jobs[0].milestone = 'publication_verified';

    f.publicationService.advance = async () => {
        f.state.jobs[0].status = 'blocked';
    };

    await assert.rejects(
        f.coordinator.advanceJob(1),
        { code: 'queue_publication_state_changed' }
    );

    assert.deepEqual(f.state.calls, []);
});

test('Concurrent settlement completion prevents duplicate advance', async () => {
    const f = fixture({
        enableSettlement: true
    });

    f.state.jobs[0].status = 'published';
    f.state.jobs[0].milestone = 'publication_verified';

    f.publicationService.advance = async () => {
        f.state.jobs[0].status = 'settled';
        f.state.jobs[0].milestone = 'settlement_completed';
    };

    const result = await f.coordinator.advanceJob(1);

    assert.equal(result.action, 'already_settled');
    assert.deepEqual(f.state.calls, []);
});

test('Disabled queue selects no jobs', async () => {
    const f = fixture();

    const result = await f.coordinator.runOnce();

    assert.equal(result.examined, 0);
    assert.deepEqual(f.state.calls, []);
});

test('Publication queue excludes active leases', async () => {
    const f = fixture({
        enablePublication: true
    });

    f.state.jobs[0].lockActive = true;

    const result = await f.coordinator.runOnce();

    assert.equal(result.examined, 0);
    assert.deepEqual(f.state.calls, []);

    assert.match(
        f.state.selectionSql,
        /lock_expires_at <= UTC_TIMESTAMP\(\)/
    );
});

test('Future publication retries are not selected', async () => {
    const f = fixture({
        enablePublication: true
    });

    f.state.jobs[0].status = 'retry_pending';
    f.state.jobs[0].retryInFuture = true;

    const result = await f.coordinator.runOnce();

    assert.equal(result.examined, 0);

    assert.match(
        f.state.selectionSql,
        /next_attempt_at <= UTC_TIMESTAMP\(\)/
    );
});

test('Cancelled jobs are excluded', async () => {
    const f = fixture({
        enablePublication: true,
        enableSettlement: true
    });

    f.state.jobs[0].status = 'cancelled';

    const result = await f.coordinator.runOnce();

    assert.equal(result.examined, 0);
});

test('Published jobs excluded when settlement disabled', async () => {
    const f = fixture({
        enablePublication: true
    });

    f.state.jobs[0].status = 'published';
    f.state.jobs[0].milestone = 'publication_verified';

    const result = await f.coordinator.runOnce();

    assert.equal(result.examined, 0);
});

test('Unverified publication excluded from settlement queue', async () => {
    const f = fixture({
        enableSettlement: true
    });

    f.state.jobs[0].status = 'published';

    const result = await f.coordinator.runOnce();

    assert.equal(result.examined, 0);
});

test('Persistent older job cannot starve later jobs', async () => {
    const calls = [];

    const f = fixture({
        batchSize: 1,
        enablePublication: true,
        publicationService: {
            async advance(id) {
                calls.push(id);

                return {
                    status: 'retry_pending'
                };
            }
        }
    });

    for (const id of [2, 3, 4]) {
        f.state.jobs.push({
            id,
            contract_id: id * 10,
            status: 'queued',
            milestone: 'package_prepared'
        });
    }

    for (let i = 0; i < 6; i++) {
        await f.coordinator.runOnce();
    }

    assert.deepEqual(calls, [1, 2, 3, 4, 1, 2]);
});

test('Persistent settlement cannot starve new publication', async () => {
    const f = fixture({
        batchSize: 1,
        enablePublication: true,
        enableSettlement: true
    });

    f.state.jobs[0].status = 'published';
    f.state.jobs[0].milestone = 'publication_verified';

    f.state.jobs.push({
        id: 2,
        contract_id: 20,
        status: 'queued',
        milestone: 'package_prepared'
    });

    await f.coordinator.runOnce();
    await f.coordinator.runOnce();

    assert.deepEqual(f.state.calls, [
        ['publication', 1],
        ['settlement', 10],
        ['publication', 2]
    ]);
});
