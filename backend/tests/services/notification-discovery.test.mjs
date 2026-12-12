import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createNotificationRepository
} from '../../lib/publication/notification-repository.js';

function fixture({
    boundary = [{ activation_event_id: '60' }],
    eligible = []
} = {}) {
    const calls = [];

    const repository = createNotificationRepository({
        db: {
            async execute(sql, parameters = []) {
                calls.push({ sql, parameters });

                if (
                    sql.includes(
                        'FROM publication_notification_configuration'
                    )
                ) {
                    return [boundary];
                }

                if (
                    sql.includes(
                        'FROM publication_job_events'
                    )
                ) {
                    return [eligible];
                }

                throw new Error('Unexpected SQL operation');
            }
        },

        publicationRepository: {
            async withTransaction() {
                throw new Error('Unexpected transaction');
            }
        },

        metadataRepository: {
            async read() {
                throw new Error('Unexpected metadata read');
            }
        }
    });

    return { repository, calls };
}

test('Reads persisted activation boundary', async () => {
    const { repository } = fixture();

    assert.equal(
        await repository.readActivationBoundary(),
        '60'
    );
});

test('Zero activation boundary is supported', async () => {
    const { repository } = fixture({
        boundary: [{ activation_event_id: '0' }]
    });

    assert.equal(
        await repository.readActivationBoundary(),
        '0'
    );
});

test('Large event identifiers preserve integer precision', async () => {
    const value = '9007199254740993';

    const { repository } = fixture({
        boundary: [{ activation_event_id: value }]
    });

    assert.equal(
        await repository.readActivationBoundary(),
        value
    );
});

test('Missing activation boundary fails closed', async () => {
    const { repository, calls } = fixture({
        boundary: []
    });

    await assert.rejects(
        repository.findEligiblePublications(),
        /notification_activation_boundary_missing/
    );

    assert.equal(calls.length, 1);
});

test('Duplicate activation configuration rejected', async () => {
    const { repository } = fixture({
        boundary: [
            { activation_event_id: '60' },
            { activation_event_id: '61' }
        ]
    });

    await assert.rejects(
        repository.readActivationBoundary(),
        /notification_activation_boundary_missing/
    );
});

test('Malformed activation boundaries rejected', async () => {
    for (const value of [
        null, undefined, '', '-1', '1.5', 'abc'
    ]) {
        const { repository } = fixture({
            boundary: [{ activation_event_id: value }]
        });

        await assert.rejects(
            repository.readActivationBoundary(),
            /notification_activation_boundary_missing/
        );
    }
});

test('Discovery returns eligible database records', async () => {
    const eligible = [{
        publication_job_id: '6',
        confirmation_event_id: '73'
    }];

    const { repository } = fixture({ eligible });

    assert.deepEqual(
        await repository.findEligiblePublications(),
        eligible
    );
});

test('Empty discovery result is supported', async () => {
    const { repository } = fixture();

    assert.deepEqual(
        await repository.findEligiblePublications(),
        []
    );
});

test('Discovery binds persisted boundary and default limit', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications();

    assert.deepEqual(
        calls[1].parameters,
        ['60', 20]
    );
});

test('Discovery supports explicit batch limits', async () => {
    for (const limit of [1, 50, 100]) {
        const { repository, calls } = fixture();

        await repository.findEligiblePublications({
            limit
        });

        assert.deepEqual(
            calls[1].parameters,
            ['60', limit]
        );
    }
});

test('Invalid batch limits rejected before database access', async () => {
    for (const limit of [
        0, -1, 101, 1.5, '20', null, NaN, Infinity
    ]) {
        const { repository, calls } = fixture();

        await assert.rejects(
            repository.findEligiblePublications({
                limit
            }),
            /notification_batch_limit_invalid/
        );

        assert.equal(calls.length, 0);
    }
});

test('Discovery SQL excludes historical events', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications();

    assert.match(
        calls[1].sql,
        /e\.id\s*>\s*\?/
    );

    assert.match(
        calls[1].sql,
        /e\.event_type\s*=\s*'publication_confirmed'/
    );
});

test('Discovery SQL requires verified publication', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications();

    const sql = calls[1].sql;

    assert.match(
        sql,
        /publication_verified_at IS NOT NULL/
    );

    assert.match(
        sql,
        /remote_publication_url IS NOT NULL/
    );

    assert.match(
        sql,
        /status IN \('published', 'settled'\)/
    );
});

test('Discovery SQL excludes complete notification sets', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications();

    const sql = calls[1].sql;

    assert.match(
        sql,
        /SELECT COUNT\(\*\)/
    );

    assert.match(
        sql,
        /FROM publication_notifications/
    );

    assert.match(
        sql,
        /n\.publication_job_id\s*=\s*p\.id/
    );

    assert.match(
        sql,
        /\)\s*<\s*3/
    );
});

test('Discovery performs only read operations', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications();

    assert.equal(calls.length, 2);

    for (const { sql } of calls) {
        assert.match(sql.trim(), /^SELECT\b/i);

        assert.doesNotMatch(
            sql,
            /\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/i
        );
    }
});

test('Discovery rereads durable boundary on subsequent cycles', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications();
    await repository.findEligiblePublications();

    assert.equal(calls.length, 4);

    assert.deepEqual(
        calls[1].parameters,
        calls[3].parameters
    );
});


test('Discovery cursor advances beyond earlier events', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications({
        limit: 20,
        afterEventId: '85'
    });

    assert.deepEqual(
        calls[1].parameters,
        ['85', 20]
    );
});

test('Discovery cursor cannot override historical exclusion', async () => {
    const { repository, calls } = fixture();

    for (const cursor of ['0', '17', '31', '59', '60']) {
        await repository.findEligiblePublications({
            afterEventId: cursor
        });
    }

    for (let i = 1; i < calls.length; i += 2) {
        assert.deepEqual(
            calls[i].parameters,
            ['60', 20]
        );
    }
});

test('Discovery cursor preserves large integer precision', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications({
        afterEventId: '9007199254740993'
    });

    assert.deepEqual(
        calls[1].parameters,
        ['9007199254740993', 20]
    );
});

test('Discovery accepts maximum unsigned event identifier', async () => {
    const { repository, calls } = fixture();

    const maximum = '18446744073709551615';

    await repository.findEligiblePublications({
        afterEventId: maximum
    });

    assert.deepEqual(
        calls[1].parameters,
        [maximum, 20]
    );
});

test('Discovery rejects invalid cursors before database access', async () => {
    for (const cursor of [
        '',
        '-1',
        '1.5',
        'abc',
        '18446744073709551616',
        -1,
        1.5,
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1,
        true,
        {},
        [],
        1n
    ]) {
        const { repository, calls } = fixture();

        await assert.rejects(
            repository.findEligiblePublications({
                afterEventId: cursor
            }),
            /notification_discovery_cursor_invalid/
        );

        assert.equal(calls.length, 0);
    }
});

test('Discovery accepts safe numeric cursors', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications({
        afterEventId: 85
    });

    assert.deepEqual(
        calls[1].parameters,
        ['85', 20]
    );
});

test('Discovery reset returns to durable activation boundary', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications({
        afterEventId: '85'
    });

    await repository.findEligiblePublications({
        afterEventId: null
    });

    assert.deepEqual(
        calls[1].parameters,
        ['85', 20]
    );

    assert.deepEqual(
        calls[3].parameters,
        ['60', 20]
    );
});

test('Discovery pagination retains existing SQL eligibility rules', async () => {
    const { repository, calls } = fixture();

    await repository.findEligiblePublications();

    await repository.findEligiblePublications({
        afterEventId: '85'
    });

    assert.equal(
        calls[1].sql,
        calls[3].sql
    );
});
