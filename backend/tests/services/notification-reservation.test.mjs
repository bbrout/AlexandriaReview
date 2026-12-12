import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createNotificationRepository
} from '../../lib/publication/notification-repository.js';

function fixture(options = {}) {
    const record = {
        id: '101',
        publication_job_id: '6',
        recipient_role: 'reviewer',
        recipient_email: 'reviewer@example.invalid',
        subject: 'Publication notification',
        body: 'Verified publication details',
        status: 'pending',
        attempt_count: 0,
        attempt_token: null,
        ...options.record
    };

    const calls = [];

    let commits = 0;
    let rollbacks = 0;
    let transactions = 0;

    const repository = createNotificationRepository({
        db: {
            async execute(sql, params) {
                calls.push({ sql, params });

                assert.match(
                    sql,
                    /publication_notification_configuration/
                );

                return [
                    options.boundary ??
                    [{ activation_event_id: '60' }]
                ];
            }
        },

        metadataRepository: {
            async read() {
                throw new Error(
                    'Unexpected metadata read'
                );
            }
        },

        publicationRepository: {
            async withTransaction(operation) {
                transactions++;

                const staged = { ...record };

                const connection = {
                    async execute(sql, params) {
                        calls.push({ sql, params });

                        if (
                            sql.includes(
                                'FROM publication_notifications n'
                            )
                        ) {
                            if (options.duplicateRows) {
                                return [[staged, staged]];
                            }

                            const eligible =
                                !options.empty &&
                                staged.status === 'pending' &&
                                staged.attempt_count === 0 &&
                                staged.attempt_token === null;

                            return [
                                eligible ? [staged] : []
                            ];
                        }

                        if (
                            sql.includes(
                                'UPDATE publication_notifications'
                            )
                        ) {
                            if (options.updateError) {
                                throw new Error(
                                    'injected_update_failure'
                                );
                            }

                            if (options.lostClaim) {
                                return [{ affectedRows: 0 }];
                            }

                            const [token, id] = params;

                            assert.equal(id, staged.id);

                            staged.status = 'sending';
                            staged.attempt_count++;
                            staged.attempt_token = token;

                            return [{ affectedRows: 1 }];
                        }

                        throw new Error(
                            'Unexpected SQL operation'
                        );
                    }
                };

                let result;

                try {
                    result = await operation(connection);

                } catch (error) {
                    rollbacks++;
                    throw error;
                }

                if (options.commitUnknown) {
                    if (options.commitActuallySucceeded) {
                        Object.assign(record, staged);
                    }

                    throw Object.assign(
                        new Error(
                            'PUBLICATION_COMMIT_OUTCOME_UNKNOWN'
                        ),
                        {
                            code:
                                'PUBLICATION_COMMIT_OUTCOME_UNKNOWN'
                        }
                    );
                }

                Object.assign(record, staged);
                commits++;

                return result;
            }
        }
    });

    return {
        repository,
        record,
        calls,
        stats: () => ({
            commits,
            rollbacks,
            transactions
        })
    };
}

test('Pending notification is reserved atomically', async () => {
    const f = fixture();

    const claim =
        await f.repository.claimNotification();

    assert.equal(f.record.status, 'sending');
    assert.equal(f.record.attempt_count, 1);
    assert.equal(f.stats().commits, 1);

    assert.equal(
        claim.attemptToken,
        f.record.attempt_token
    );
});

test('Reservation returns exact persisted message', async () => {
    const f = fixture();

    const claim =
        await f.repository.claimNotification();

    assert.equal(claim.id, '101');
    assert.equal(claim.publicationJobId, '6');
    assert.equal(claim.role, 'reviewer');

    assert.equal(
        claim.recipient,
        f.record.recipient_email
    );

    assert.equal(claim.subject, f.record.subject);
    assert.equal(claim.body, f.record.body);
    assert.equal(claim.attemptCount, 1);

    assert.ok(Object.isFrozen(claim));
});

test('Reservation assigns a valid UUID attempt token', async () => {
    const f = fixture();

    const claim =
        await f.repository.claimNotification();

    assert.match(
        claim.attemptToken,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
});

test('Separate reservations receive distinct tokens', async () => {
    const a = fixture();
    const b = fixture();

    const first =
        await a.repository.claimNotification();

    const second =
        await b.repository.claimNotification();

    assert.notEqual(
        first.attemptToken,
        second.attemptToken
    );
});

test('Empty queue returns null without an update', async () => {
    const f = fixture({ empty: true });

    assert.equal(
        await f.repository.claimNotification(),
        null
    );

    assert.equal(f.calls.length, 2);
    assert.equal(f.record.status, 'pending');
});

test('Repeated reservation cannot claim same record', async () => {
    const f = fixture();

    assert.ok(
        await f.repository.claimNotification()
    );

    assert.equal(
        await f.repository.claimNotification(),
        null
    );

    assert.equal(f.record.attempt_count, 1);
});

test('Previously attempted notifications are excluded', async () => {
    for (const status of [
        'sending',
        'sent',
        'failed',
        'uncertain'
    ]) {
        const f = fixture({
            record: { status }
        });

        assert.equal(
            await f.repository.claimNotification(),
            null
        );
    }
});

test('Pending record with previous attempt is excluded', async () => {
    const f = fixture({
        record: {
            attempt_count: 1
        }
    });

    assert.equal(
        await f.repository.claimNotification(),
        null
    );
});

test('Pending record with existing token is excluded', async () => {
    const f = fixture({
        record: {
            attempt_token: 'existing-token'
        }
    });

    assert.equal(
        await f.repository.claimNotification(),
        null
    );
});

test('Missing activation boundary prevents reservation', async () => {
    const f = fixture({
        boundary: []
    });

    await assert.rejects(
        f.repository.claimNotification(),
        /notification_activation_boundary_missing/
    );

    assert.equal(f.stats().transactions, 0);
});

test('Reservation SQL enforces historical exclusion', async () => {
    const f = fixture();

    await f.repository.claimNotification();

    const { sql, params } = f.calls[1];

    assert.deepEqual(params, ['60']);

    assert.match(
        sql,
        /e\.id\s*>\s*\?/
    );

    assert.match(
        sql,
        /e\.event_type\s*=\s*'publication_confirmed'/
    );
});

test('Reservation SQL requires verified publication', async () => {
    const f = fixture();

    await f.repository.claimNotification();

    const sql = f.calls[1].sql;

    assert.match(
        sql,
        /publication_verified_at\s+IS NOT NULL/
    );

    assert.match(
        sql,
        /remote_publication_url\s+IS NOT NULL/
    );

    assert.match(
        sql,
        /p\.status\s*=\s*'published'/
    );

    assert.match(
        sql,
        /p\.status\s*=\s*'settled'/
    );

    assert.match(
        sql,
        /'publication_verified'/
    );

    assert.match(
        sql,
        /'settlement_completed'/
    );
});

test('Reservation SQL requires unique confirmation event', async () => {
    const f = fixture();

    await f.repository.claimNotification();

    const sql = f.calls[1].sql;

    assert.match(
        sql,
        /SELECT COUNT\(\*\)/
    );

    assert.match(
        sql,
        /\)\s*=\s*1/
    );
});

test('Reservation SQL locks selected notification', async () => {
    const f = fixture();

    await f.repository.claimNotification();

    assert.match(
        f.calls[1].sql,
        /LIMIT 1\s+FOR UPDATE/
    );
});

test('Reservation update retains conditional state guards', async () => {
    const f = fixture();

    await f.repository.claimNotification();

    const sql = f.calls[2].sql;

    assert.match(
        sql,
        /WHERE id\s*=\s*\?/
    );

    assert.match(
        sql,
        /AND status\s*=\s*'pending'/
    );

    assert.match(
        sql,
        /AND attempt_count\s*=\s*0/
    );

    assert.match(
        sql,
        /AND attempt_token IS NULL/
    );

    assert.match(
        sql,
        /attempt_started_at\s*=\s*UTC_TIMESTAMP\(\)/
    );
});

test('Unexpected duplicate selection fails closed', async () => {
    const f = fixture({
        duplicateRows: true
    });

    await assert.rejects(
        f.repository.claimNotification(),
        /notification_claim_result_invalid/
    );

    assert.equal(f.stats().rollbacks, 1);
    assert.equal(f.record.status, 'pending');
});

test('Lost reservation causes rollback', async () => {
    const f = fixture({
        lostClaim: true
    });

    await assert.rejects(
        f.repository.claimNotification(),
        /notification_claim_failed/
    );

    assert.equal(f.stats().rollbacks, 1);
    assert.equal(f.record.status, 'pending');
});

test('Database update failure causes rollback', async () => {
    const f = fixture({
        updateError: true
    });

    await assert.rejects(
        f.repository.claimNotification(),
        /injected_update_failure/
    );

    assert.equal(f.stats().rollbacks, 1);
    assert.equal(f.record.status, 'pending');
});

test('Unknown commit outcome returns no authorized claim', async () => {
    for (const committed of [false, true]) {
        const f = fixture({
            commitUnknown: true,
            commitActuallySucceeded: committed
        });

        await assert.rejects(
            f.repository.claimNotification(),
            /PUBLICATION_COMMIT_OUTCOME_UNKNOWN/
        );

        assert.equal(f.stats().commits, 0);

        assert.equal(
            f.record.status,
            committed ? 'sending' : 'pending'
        );
    }
});

test('Committed reservation with lost acknowledgement is not reclaimed', async () => {
    const options = {
        commitUnknown: true,
        commitActuallySucceeded: true
    };

    const f = fixture(options);

    await assert.rejects(
        f.repository.claimNotification(),
        /PUBLICATION_COMMIT_OUTCOME_UNKNOWN/
    );

    options.commitUnknown = false;

    assert.equal(
        await f.repository.claimNotification(),
        null
    );

    assert.equal(f.record.attempt_count, 1);
});
