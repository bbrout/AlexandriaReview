import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createPublicationService
} from '../../lib/services/publication-service.js';

function fixture(options = {}) {
    const calls = [];

    const date = new Date('2026-12-01T00:00:00Z');

    const job = {
        id: '123',
        contract_id: '456',
        ar_submission_id: '789',
        status: options.status ?? 'queued',
        milestone: 'package_prepared',
        remote_published_at: date,
        publication_verified_at: date,
        remote_publication_url:
            'https://example.org/article/view/1'
    };

    const submission = {
        id: '789',
        status: 'reviewed',
        published_at: null,
        ...options.submission
    };

    const db = {
        async execute(sql, args) {
            calls.push('lookup');
            assert.deepEqual(args, [123]);

            return [
                options.missingJob ? [] : [job]
            ];
        }
    };

    const repository = {
        async withTransaction(fn) {
            calls.push('transaction');

            return fn({
                async execute(sql, args) {
                    if (sql.includes('FROM publication_jobs')) {
                        calls.push('lock_job');
                        assert.deepEqual(args, [123]);

                        return [[{
                            ...job,
                            ...options.durableJob
                        }]];
                    }

                    if (sql.includes('FROM submissions')) {
                        calls.push('lock_submission');

                        assert.deepEqual(args, [
                            '456', '789'
                        ]);

                        return [
                            options.missingSubmission
                                ? []
                                : [submission]
                        ];
                    }

                    if (sql.includes('UPDATE submissions')) {
                        calls.push('update_submission');

                        assert.deepEqual(args, [
                            date, '789'
                        ]);

                        return [{
                            affectedRows:
                                options.affectedRows ?? 1
                        }];
                    }

                    throw new Error('unexpected_sql');
                }
            });
        }
    };

    const service = createPublicationService({
        db,
        repository,

        async loadExecutionContext(id) {
            calls.push('context');

            return {
                jobId: id,
                contractId: '456',
                source: '/synthetic/package.pdf',
                adapter: {},
                metadata: { sectionId: 1 },
                sectionId: 1,
                locale: 'en',
                genreId: 1,
                completion: {},
                ...options.context
            };
        },

        executor: {
            async execute(input) {
                calls.push('execute');

                assert.equal(input.jobId, 123);
                assert.equal(input.sectionId, 1);

                if (options.executionError) {
                    throw new Error('synthetic_failure');
                }

                return options.result ?? {
                    status: 'retry_pending'
                };
            }
        }
    });

    return { service, calls, date };
}

for (const id of [
    null, undefined, {}, [], true, 0, -1,
    '001', '1e3', '1.5', '123 OR 1=1',
    '9007199254740992', ' 123'
]) {
    test(`Reject invalid job ID: ${JSON.stringify(id)}`, async () => {
        const { service, calls } = fixture();

        await assert.rejects(
            service.advance(id),
            /invalid_publication_job_id/
        );

        assert.equal(calls.length, 0);
    });
}

test('Missing job prevents execution', async () => {
    const { service, calls } = fixture({
        missingJob: true
    });

    await assert.rejects(
        service.advance(123),
        /publication_job_missing/
    );

    assert.deepEqual(calls, ['lookup']);
});

for (const status of [
    'queued', 'retry_pending', 'scheduled', 'running'
]) {
    test(`Delegate executable job: ${status}`, async () => {
        const { service, calls } = fixture({ status });

        assert.deepEqual(
            await service.advance(123),
            { status: 'retry_pending' }
        );

        assert.deepEqual(calls, [
            'lookup', 'context', 'execute'
        ]);
    });
}

test('Blocked job cannot execute', async () => {
    const { service, calls } = fixture({
        status: 'blocked'
    });

    assert.equal(
        (await service.advance(123)).status,
        'blocked'
    );

    assert.deepEqual(calls, ['lookup']);
});

test('Unknown job state rejected', async () => {
    const { service } = fixture({
        status: 'unknown'
    });

    await assert.rejects(
        service.advance(123),
        /invalid_publication_job_state/
    );
});

for (const context of [
    { jobId: 124 },
    { contractId: '457' }
]) {
    test('Mismatched execution context rejected', async () => {
        const { service, calls } = fixture({ context });

        await assert.rejects(
            service.advance(123),
            /publication_context_mismatch/
        );

        assert.deepEqual(calls, [
            'lookup', 'context'
        ]);
    });
}

test('Incomplete execution context rejected', async () => {
    const { service } = fixture({
        context: { completion: null }
    });

    await assert.rejects(
        service.advance(123),
        /publication_context_incomplete/
    );
});

test('Engine failure cannot mark submission published', async () => {
    const { service, calls } = fixture({
        executionError: true
    });

    await assert.rejects(
        service.advance(123),
        /synthetic_failure/
    );

    assert.deepEqual(calls, [
        'lookup', 'context', 'execute'
    ]);
});

test('Verified publication synchronizes submission', async () => {
    const { service, calls } = fixture({
        result: { status: 'published' },
        durableJob: {
            status: 'published',
            milestone: 'publication_verified'
        }
    });

    assert.equal(
        (await service.advance(123)).status,
        'published'
    );

    assert.deepEqual(calls, [
        'lookup', 'context', 'execute',
        'transaction', 'lock_job',
        'lock_submission', 'update_submission'
    ]);
});

test('Engine success alone cannot authorize synchronization', async () => {
    const { service, calls } = fixture({
        result: { status: 'published' }
    });

    await assert.rejects(
        service.advance(123),
        /publication_not_verified/
    );

    assert.ok(!calls.includes('update_submission'));
});

for (const [status, milestone] of [
    ['published', 'publication_verified'],
    ['settled', 'settlement_completed']
]) {
    test(`Recover ${status} job without remote delivery`, async () => {
        const { service, calls } = fixture({
            status,
            durableJob: { status, milestone },
            submission: {
                status: 'published',
                published_at:
                    new Date('2026-12-01T00:00:00Z')
            }
        });

        const result = await service.advance(123);

        assert.equal(result.status, status);
        assert.equal(result.recovered, true);

        assert.deepEqual(calls, [
            'lookup', 'transaction',
            'lock_job', 'lock_submission'
        ]);
    });
}

for (const field of [
    'remote_published_at',
    'publication_verified_at',
    'remote_publication_url'
]) {
    test(`Missing durable evidence: ${field}`, async () => {
        const { service, calls } = fixture({
            status: 'published',
            durableJob: {
                milestone: 'publication_verified',
                [field]: null
            }
        });

        await assert.rejects(
            service.advance(123),
            /publication_not_verified/
        );

        assert.ok(!calls.includes('update_submission'));
    });
}

test('Submission identity mismatch rejected', async () => {
    const { service } = fixture({
        status: 'published',
        durableJob: {
            milestone: 'publication_verified'
        },
        missingSubmission: true
    });

    await assert.rejects(
        service.advance(123),
        /publication_submission_mismatch/
    );
});

test('Conflicting publication date rejected', async () => {
    const { service } = fixture({
        status: 'published',
        durableJob: {
            milestone: 'publication_verified'
        },
        submission: {
            status: 'published',
            published_at:
                new Date('2026-11-01T00:00:00Z')
        }
    });

    await assert.rejects(
        service.advance(123),
        /publication_date_mismatch/
    );
});

test('Invalid submission state rejected', async () => {
    const { service } = fixture({
        status: 'published',
        durableJob: {
            milestone: 'publication_verified'
        },
        submission: {
            status: 'unknown'
        }
    });

    await assert.rejects(
        service.advance(123),
        /invalid_submission_state/
    );
});

test('Failed update cannot report success', async () => {
    const { service } = fixture({
        status: 'published',
        durableJob: {
            milestone: 'publication_verified'
        },
        affectedRows: 0
    });

    await assert.rejects(
        service.advance(123),
        /submission_update_failed/
    );
});
