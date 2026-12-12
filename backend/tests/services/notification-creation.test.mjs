import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createNotificationRepository
} from '../../lib/publication/notification-repository.js';

const packageHash = 'a'.repeat(64);

function fixture(options = {}) {
    const job = {
        id: '6',
        contract_id: '10',
        journal_id: '7',
        ar_submission_id: '18',
        package_sha256: packageHash,
        status: 'published',
        milestone: 'publication_verified',
        publication_verified_at: new Date(),
        remote_publication_url:
            'https://journal.example.invalid/article/view/58',
        ...options.job
    };

    const snapshot = {
        jobId: 6,
        packageSha256: packageHash,
        metadata: {
            title: 'The Spiral Structure of NGC 3198'
        }
    };

    const recipients = {
        author_email: 'author@example.invalid',
        reviewer_email: 'reviewer@example.invalid',
        journal_email: 'journal@example.invalid',
        journal_name: 'Alexandria Review Journal',
        ...options.recipients
    };

    const records = [
        ...(options.existing || [])
    ];

    const calls = [];

    let commits = 0;
    let rollbacks = 0;
    let insertAttempts = 0;

    const repository = createNotificationRepository({
        db: {
            async execute(sql, params) {
                calls.push({ sql, params });

                assert.match(
                    sql,
                    /publication_notification_configuration/
                );

                return [[{
                    activation_event_id: '60'
                }]];
            }
        },

        metadataRepository: {
            async read(id) {
                assert.equal(id, 6);

                return Object.hasOwn(options, 'snapshot')
                    ? options.snapshot
                    : snapshot;
            }
        },

        publicationRepository: {
            async withTransaction(operation) {
                const staged = records.map(
                    row => ({ ...row })
                );

                const connection = {
                    async execute(sql, params) {
                        calls.push({ sql, params });

                        if (
                            sql.includes(
                                'FROM publication_jobs'
                            )
                        ) {
                            assert.match(
                                sql,
                                /FOR UPDATE/
                            );

                            assert.deepEqual(params, [6]);

                            return [
                                options.missingJob
                                    ? []
                                    : [job]
                            ];
                        }

                        if (
                            sql.includes(
                                'FROM publication_job_events'
                            )
                        ) {
                            return [
                                options.events ??
                                [{ id: '73' }]
                            ];
                        }

                        if (
                            sql.includes(
                                'FROM publication_notifications'
                            )
                        ) {
                            assert.match(
                                sql,
                                /FOR UPDATE/
                            );

                            return [staged];
                        }

                        if (
                            sql.includes(
                                'FROM author_reviewer_contracts'
                            )
                        ) {
                            assert.deepEqual(
                                params,
                                ['10', '18', '7']
                            );

                            return [
                                options.missingContract
                                    ? []
                                    : [recipients]
                            ];
                        }

                        if (
                            sql.includes(
                                'INSERT INTO publication_notifications'
                            )
                        ) {
                            insertAttempts++;

                            if (
                                options.failInsertAt ===
                                insertAttempts
                            ) {
                                throw new Error(
                                    'injected_insert_failure'
                                );
                            }

                            const [
                                publication_job_id,
                                recipient_role,
                                recipient_email,
                                subject,
                                body,
                                status,
                                last_error_code
                            ] = params;

                            assert.ok(
                                !staged.some(
                                    row =>
                                        row.recipient_role ===
                                        recipient_role
                                ),
                                'Duplicate notification insert'
                            );

                            staged.push({
                                publication_job_id,
                                recipient_role,
                                recipient_email,
                                subject,
                                body,
                                status,
                                last_error_code
                            });

                            return [{ affectedRows: 1 }];
                        }

                        throw new Error(
                            'Unexpected SQL operation'
                        );
                    }
                };

                try {
                    const result =
                        await operation(connection);

                    records.splice(
                        0,
                        records.length,
                        ...staged
                    );

                    commits++;

                    return result;

                } catch (error) {
                    rollbacks++;
                    throw error;
                }
            }
        }
    });

    return {
        repository,
        records,
        calls,
        stats: () => ({
            commits,
            rollbacks,
            insertAttempts
        })
    };
}

test('Creates exactly three pending notifications', async () => {
    const f = fixture();

    assert.deepEqual(
        await f.repository.createNotifications(6),
        {
            eligible: true,
            created: 3,
            failed: 0
        }
    );

    assert.deepEqual(
        f.records.map(r => r.recipient_role),
        ['author', 'reviewer', 'journal']
    );

    assert.ok(
        f.records.every(r => r.status === 'pending')
    );

    assert.equal(f.stats().commits, 1);
});

test('Each message is bound to its correct recipient', async () => {
    const f = fixture();

    await f.repository.createNotifications(6);

    for (const row of f.records) {
        assert.equal(
            row.recipient_email,
            `${row.recipient_role}@example.invalid`
        );

        assert.equal(row.publication_job_id, 6);
    }
});

test('Frozen manuscript title and publication details preserved', async () => {
    const f = fixture();

    await f.repository.createNotifications(6);

    for (const row of f.records) {
        assert.ok(
            row.body.includes(
                'The Spiral Structure of NGC 3198'
            )
        );

        assert.ok(
            row.body.includes(
                'Alexandria Review Journal'
            )
        );

        assert.ok(
            row.body.includes(
                'https://journal.example.invalid/article/view/58'
            )
        );

        assert.ok(row.body.includes('Contract: #10'));
    }
});

test('Repeated creation does not duplicate records', async () => {
    const f = fixture();

    await f.repository.createNotifications(6);

    assert.deepEqual(
        await f.repository.createNotifications(6),
        {
            eligible: true,
            created: 0
        }
    );

    assert.equal(f.records.length, 3);
    assert.equal(f.stats().insertAttempts, 3);
});

test('Existing records are preserved unchanged', async () => {
    const existing = {
        recipient_role: 'author',
        status: 'sent',
        body: 'Original immutable notification'
    };

    const f = fixture({
        existing: [existing]
    });

    const result =
        await f.repository.createNotifications(6);

    assert.equal(result.created, 2);
    assert.equal(f.records.length, 3);
    assert.deepEqual(f.records[0], existing);
});

test('Historical publications are excluded', async () => {
    for (const eventId of ['17', '31', '45', '59', '60']) {
        const f = fixture({
            events: [{ id: eventId }]
        });

        assert.deepEqual(
            await f.repository.createNotifications(6),
            {
                eligible: false,
                created: 0
            }
        );

        assert.equal(f.records.length, 0);
    }
});

test('Settled publications remain eligible', async () => {
    const f = fixture({
        job: {
            status: 'settled',
            milestone: 'settlement_completed'
        }
    });

    const result =
        await f.repository.createNotifications(6);

    assert.equal(result.created, 3);
});

test('Unverified publication states are excluded', async () => {
    for (const status of [
        'queued',
        'running',
        'scheduled',
        'blocked',
        'retry_pending',
        'cancelled'
    ]) {
        const f = fixture({
            job: { status }
        });

        const result =
            await f.repository.createNotifications(6);

        assert.equal(result.eligible, false);
        assert.equal(f.records.length, 0);
    }
});

test('Incorrect publication milestone is excluded', async () => {
    const f = fixture({
        job: {
            milestone: 'issue_assigned'
        }
    });

    const result =
        await f.repository.createNotifications(6);

    assert.equal(result.eligible, false);
    assert.equal(f.records.length, 0);
});

test('Missing verification timestamp is excluded', async () => {
    const f = fixture({
        job: {
            publication_verified_at: null
        }
    });

    const result =
        await f.repository.createNotifications(6);

    assert.equal(result.eligible, false);
});

test('Missing publication URL is excluded', async () => {
    const f = fixture({
        job: {
            remote_publication_url: null
        }
    });

    const result =
        await f.repository.createNotifications(6);

    assert.equal(result.eligible, false);
});

test('Missing publication job is rejected', async () => {
    const f = fixture({
        missingJob: true
    });

    await assert.rejects(
        f.repository.createNotifications(6),
        /notification_publication_job_missing/
    );

    assert.equal(f.records.length, 0);
});

test('Missing confirmation event is rejected', async () => {
    const f = fixture({
        events: []
    });

    await assert.rejects(
        f.repository.createNotifications(6),
        /notification_confirmation_event_invalid/
    );

    assert.equal(f.records.length, 0);
});

test('Duplicate confirmation events are rejected', async () => {
    const f = fixture({
        events: [{ id: '73' }, { id: '74' }]
    });

    await assert.rejects(
        f.repository.createNotifications(6),
        /notification_confirmation_event_invalid/
    );

    assert.equal(f.records.length, 0);
});

test('Missing frozen metadata is rejected', async () => {
    const f = fixture({
        snapshot: null
    });

    await assert.rejects(
        f.repository.createNotifications(6),
        /notification_metadata_binding_invalid/
    );

    assert.equal(f.records.length, 0);
});

test('Metadata belonging to another job is rejected', async () => {
    const f = fixture({
        snapshot: {
            jobId: 99,
            packageSha256: packageHash
        }
    });

    await assert.rejects(
        f.repository.createNotifications(6),
        /notification_metadata_binding_invalid/
    );
});

test('Conflicting metadata package hash is rejected', async () => {
    const f = fixture({
        snapshot: {
            jobId: 6,
            packageSha256: 'b'.repeat(64)
        }
    });

    await assert.rejects(
        f.repository.createNotifications(6),
        /notification_metadata_binding_invalid/
    );
});

test('Missing contract association is rejected', async () => {
    const f = fixture({
        missingContract: true
    });

    await assert.rejects(
        f.repository.createNotifications(6),
        /notification_contract_binding_invalid/
    );

    assert.equal(f.records.length, 0);
});

test('Missing recipient does not prevent other notifications', async () => {
    const f = fixture({
        recipients: {
            reviewer_email: null
        }
    });

    assert.deepEqual(
        await f.repository.createNotifications(6),
        {
            eligible: true,
            created: 3,
            failed: 1
        }
    );

    const reviewer = f.records.find(
        r => r.recipient_role === 'reviewer'
    );

    assert.equal(reviewer.status, 'failed');
    assert.equal(reviewer.recipient_email, '');

    assert.equal(
        reviewer.last_error_code,
        'notification_recipient_invalid'
    );

    assert.equal(
        f.records.filter(
            r => r.status === 'pending'
        ).length,
        2
    );
});

test('Malformed and multiple recipient addresses rejected', async () => {
    for (const address of [
        '',
        'invalid-address',
        'a@example.invalid,b@example.invalid',
        'a@example.invalid;b@example.invalid',
        'Name <a@example.invalid>',
        'a@example.invalid\nb@example.invalid',
        'a'.repeat(321) + '@example.invalid'
    ]) {
        const f = fixture({
            recipients: {
                author_email: address
            }
        });

        await f.repository.createNotifications(6);

        const author = f.records.find(
            r => r.recipient_role === 'author'
        );

        assert.equal(author.status, 'failed');
        assert.equal(author.recipient_email, '');
    }
});

test('Recipient surrounding whitespace is removed', async () => {
    const f = fixture({
        recipients: {
            author_email: '  author@example.invalid  '
        }
    });

    await f.repository.createNotifications(6);

    assert.equal(
        f.records[0].recipient_email,
        'author@example.invalid'
    );

    assert.equal(f.records[0].status, 'pending');
});

test('Partial insert failure rolls back entire creation', async () => {
    for (const failInsertAt of [1, 2, 3]) {
        const f = fixture({ failInsertAt });

        await assert.rejects(
            f.repository.createNotifications(6),
            /injected_insert_failure/
        );

        assert.equal(f.records.length, 0);
        assert.equal(f.stats().commits, 0);
        assert.equal(f.stats().rollbacks, 1);
    }
});

test('Rollback preserves previously committed records', async () => {
    const existing = {
        recipient_role: 'author',
        status: 'sent'
    };

    const f = fixture({
        existing: [existing],
        failInsertAt: 2
    });

    await assert.rejects(
        f.repository.createNotifications(6),
        /injected_insert_failure/
    );

    assert.deepEqual(f.records, [existing]);
});

test('Invalid job identifiers rejected before database access', async () => {
    for (const id of [
        0, -1, null, undefined, '', 'abc',
        1.5, '9007199254740993'
    ]) {
        const f = fixture();

        await assert.rejects(
            f.repository.createNotifications(id),
            /notification_job_identifier_invalid/
        );

        assert.equal(f.calls.length, 0);
    }
});
