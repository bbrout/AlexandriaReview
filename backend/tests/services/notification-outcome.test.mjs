import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createNotificationRepository
} from '../../lib/publication/notification-repository.js';

const token =
    '12345678-1234-4123-8123-123456789abc';

const otherToken =
    '87654321-1234-4123-8123-123456789abc';

const success = {
    id: '101',
    attemptToken: token,
    status: 'sent',
    messageId: '<notification@example.invalid>'
};

const failure = {
    id: '101',
    attemptToken: token,
    status: 'failed',
    errorCode: 'smtp_recipient_rejected'
};

const uncertain = {
    id: '101',
    attemptToken: token,
    status: 'uncertain',
    errorCode: 'smtp_outcome_unknown'
};

function fixture(options = {}) {
    const record = {
        id: '101',
        status: 'sending',
        attempt_count: 1,
        attempt_token: token,
        smtp_message_id: null,
        sent_at: null,
        last_error_code: null,
        ...options.record
    };

    const calls = [];

    let commits = 0;
    let rollbacks = 0;
    let transactions = 0;
    let updates = 0;

    const repository = createNotificationRepository({
        db: {
            async execute() {
                throw new Error(
                    'Unexpected nontransactional database access'
                );
            }
        },

        metadataRepository: {
            async read() {
                throw new Error(
                    'Unexpected metadata access'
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
                                'FROM publication_notifications'
                            )
                        ) {
                            assert.match(
                                sql,
                                /FOR UPDATE/
                            );

                            assert.deepEqual(
                                params,
                                [record.id]
                            );

                            return [
                                options.missing
                                    ? []
                                    : [staged]
                            ];
                        }

                        if (
                            sql.includes(
                                'UPDATE publication_notifications'
                            )
                        ) {
                            updates++;

                            if (options.updateError) {
                                throw new Error(
                                    'injected_update_failure'
                                );
                            }

                            if (options.lostUpdate) {
                                return [{
                                    affectedRows: 0
                                }];
                            }

                            const [
                                status,
                                messageId,
                                timestampStatus,
                                errorCode,
                                id,
                                attemptToken
                            ] = params;

                            assert.equal(id, staged.id);

                            assert.equal(
                                attemptToken,
                                staged.attempt_token
                            );

                            assert.equal(
                                timestampStatus,
                                status
                            );

                            assert.equal(
                                staged.status,
                                'sending'
                            );

                            staged.status = status;

                            staged.smtp_message_id =
                                messageId;

                            staged.sent_at =
                                status === 'sent'
                                    ? new Date()
                                    : null;

                            staged.last_error_code =
                                errorCode;

                            return [{
                                affectedRows: 1
                            }];
                        }

                        throw new Error(
                            'Unexpected SQL operation'
                        );
                    }
                };

                let result;

                try {
                    result =
                        await operation(connection);

                } catch (error) {
                    rollbacks++;
                    throw error;
                }

                if (options.commitUnknown) {
                    if (options.commitActuallySucceeded) {
                        Object.assign(record, staged);
                    }

                    throw new Error(
                        'PUBLICATION_COMMIT_OUTCOME_UNKNOWN'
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
            transactions,
            updates
        })
    };
}

test('SMTP acceptance records sent outcome', async () => {
    const f = fixture();

    const result =
        await f.repository.recordNotificationOutcome(
            success
        );

    assert.deepEqual(result, {
        recorded: true,
        advanced: true,
        status: 'sent'
    });

    assert.equal(f.record.status, 'sent');

    assert.equal(
        f.record.smtp_message_id,
        success.messageId
    );

    assert.ok(f.record.sent_at instanceof Date);
    assert.equal(f.record.last_error_code, null);
    assert.equal(f.stats().commits, 1);
});

test('Definitive failure records failed outcome', async () => {
    const f = fixture();

    const result =
        await f.repository.recordNotificationOutcome(
            failure
        );

    assert.equal(result.status, 'failed');
    assert.equal(f.record.status, 'failed');
    assert.equal(f.record.smtp_message_id, null);
    assert.equal(f.record.sent_at, null);

    assert.equal(
        f.record.last_error_code,
        failure.errorCode
    );
});

test('Ambiguous transmission records uncertain outcome', async () => {
    const f = fixture();

    const result =
        await f.repository.recordNotificationOutcome(
            uncertain
        );

    assert.equal(result.status, 'uncertain');
    assert.equal(f.record.status, 'uncertain');
    assert.equal(f.record.sent_at, null);

    assert.equal(
        f.record.last_error_code,
        uncertain.errorCode
    );
});

test('Attempt evidence is retained after completion', async () => {
    const f = fixture();

    await f.repository.recordNotificationOutcome(
        success
    );

    assert.equal(f.record.attempt_token, token);
    assert.equal(f.record.attempt_count, 1);
});

test('Identical terminal outcomes are idempotent', async () => {
    for (const outcome of [
        success,
        failure,
        uncertain
    ]) {
        const f = fixture();

        await f.repository.recordNotificationOutcome(
            outcome
        );

        const before = { ...f.record };

        const result =
            await f.repository.recordNotificationOutcome(
                outcome
            );

        assert.deepEqual(result, {
            recorded: true,
            advanced: false,
            status: outcome.status
        });

        assert.deepEqual(f.record, before);
        assert.equal(f.stats().updates, 1);
    }
});

test('Conflicting terminal transitions are rejected', async () => {
    const outcomes = [
        success,
        failure,
        uncertain
    ];

    for (const first of outcomes) {
        for (const second of outcomes) {
            if (first.status === second.status) {
                continue;
            }

            const f = fixture();

            await f.repository.recordNotificationOutcome(
                first
            );

            const before = { ...f.record };

            await assert.rejects(
                f.repository.recordNotificationOutcome(
                    second
                ),
                /notification_outcome_conflict/
            );

            assert.deepEqual(f.record, before);
        }
    }
});

test('Conflicting SMTP message identifier rejected', async () => {
    const f = fixture();

    await f.repository.recordNotificationOutcome(
        success
    );

    await assert.rejects(
        f.repository.recordNotificationOutcome({
            ...success,
            messageId: '<different@example.invalid>'
        }),
        /notification_outcome_conflict/
    );
});

test('Conflicting failure evidence rejected', async () => {
    const f = fixture();

    await f.repository.recordNotificationOutcome(
        failure
    );

    await assert.rejects(
        f.repository.recordNotificationOutcome({
            ...failure,
            errorCode: 'different_error'
        }),
        /notification_outcome_conflict/
    );
});

test('Incorrect attempt token rejected', async () => {
    const f = fixture();

    await assert.rejects(
        f.repository.recordNotificationOutcome({
            ...success,
            attemptToken: otherToken
        }),
        /notification_attempt_ownership_invalid/
    );

    assert.equal(f.stats().updates, 0);
});

test('Incorrect attempt count rejected', async () => {
    for (const count of [0, 2, 3]) {
        const f = fixture({
            record: {
                attempt_count: count
            }
        });

        await assert.rejects(
            f.repository.recordNotificationOutcome(
                success
            ),
            /notification_attempt_ownership_invalid/
        );

        assert.equal(f.stats().updates, 0);
    }
});

test('Pending notification cannot be finalized', async () => {
    const f = fixture({
        record: {
            status: 'pending',
            attempt_count: 0,
            attempt_token: null
        }
    });

    await assert.rejects(
        f.repository.recordNotificationOutcome(
            success
        ),
        /notification_attempt_ownership_invalid/
    );
});

test('Missing notification rejected', async () => {
    const f = fixture({
        missing: true
    });

    await assert.rejects(
        f.repository.recordNotificationOutcome(
            success
        ),
        /notification_record_missing/
    );

    assert.equal(f.stats().updates, 0);
});

test('Invalid identifiers rejected before transaction', async () => {
    for (const id of [
        0, -1, null, undefined, '',
        'abc', 1.5, true,
        9007199254740992,
        '18446744073709551616'
    ]) {
        const f = fixture();

        await assert.rejects(
            f.repository.recordNotificationOutcome({
                ...success,
                id
            }),
            /notification_identifier_invalid/
        );

        assert.equal(f.stats().transactions, 0);
    }
});

test('Large notification identifiers retain precision', async () => {
    const id = '9007199254740993';

    const f = fixture({
        record: { id }
    });

    await f.repository.recordNotificationOutcome({
        ...success,
        id
    });

    assert.deepEqual(
        f.calls[0].params,
        [id]
    );

    assert.equal(f.calls[1].params[4], id);
});

test('Invalid attempt tokens rejected before transaction', async () => {
    for (const attemptToken of [
        null, undefined, '', 'invalid',
        '12345678-1234-1123-8123-123456789abc'
    ]) {
        const f = fixture();

        await assert.rejects(
            f.repository.recordNotificationOutcome({
                ...success,
                attemptToken
            }),
            /notification_attempt_token_invalid/
        );

        assert.equal(f.stats().transactions, 0);
    }
});

test('Nonterminal and unknown outcomes rejected', async () => {
    for (const status of [
        'pending', 'sending', 'delivered',
        '', null, undefined
    ]) {
        const f = fixture();

        await assert.rejects(
            f.repository.recordNotificationOutcome({
                ...success,
                status
            }),
            /notification_outcome_invalid/
        );

        assert.equal(f.stats().transactions, 0);
    }
});

test('Invalid success evidence rejected', async () => {
    for (const messageId of [
        null, '', '   ',
        'a'.repeat(256),
        'message\nidentifier',
        'message\0identifier'
    ]) {
        const f = fixture();

        await assert.rejects(
            f.repository.recordNotificationOutcome({
                ...success,
                messageId
            }),
            /notification_success_evidence_invalid/
        );

        assert.equal(f.stats().transactions, 0);
    }
});

test('Success cannot include failure evidence', async () => {
    const f = fixture();

    await assert.rejects(
        f.repository.recordNotificationOutcome({
            ...success,
            errorCode: 'smtp_error'
        }),
        /notification_success_evidence_invalid/
    );
});

test('Failure requires bounded sanitized error code', async () => {
    for (const errorCode of [
        null, '', 'contains spaces',
        'contains@email.invalid',
        'line\nbreak',
        'a'.repeat(129)
    ]) {
        const f = fixture();

        await assert.rejects(
            f.repository.recordNotificationOutcome({
                ...failure,
                errorCode
            }),
            /notification_failure_evidence_invalid/
        );

        assert.equal(f.stats().transactions, 0);
    }
});

test('Failure cannot include success evidence', async () => {
    const f = fixture();

    await assert.rejects(
        f.repository.recordNotificationOutcome({
            ...failure,
            messageId: success.messageId
        }),
        /notification_failure_evidence_invalid/
    );
});

test('Outcome SQL preserves conditional ownership guards', async () => {
    const f = fixture();

    await f.repository.recordNotificationOutcome(
        success
    );

    const sql = f.calls[1].sql;

    assert.match(
        sql,
        /WHERE id\s*=\s*\?/
    );

    assert.match(
        sql,
        /AND status\s*=\s*'sending'/
    );

    assert.match(
        sql,
        /AND attempt_count\s*=\s*1/
    );

    assert.match(
        sql,
        /AND attempt_token\s*=\s*\?/
    );

    assert.match(
        sql,
        /THEN UTC_TIMESTAMP\(\)/
    );
});

test('Lost outcome update causes rollback', async () => {
    const f = fixture({
        lostUpdate: true
    });

    await assert.rejects(
        f.repository.recordNotificationOutcome(
            success
        ),
        /notification_outcome_recording_failed/
    );

    assert.equal(f.record.status, 'sending');
    assert.equal(f.stats().rollbacks, 1);
});

test('Database update failure causes rollback', async () => {
    const f = fixture({
        updateError: true
    });

    await assert.rejects(
        f.repository.recordNotificationOutcome(
            success
        ),
        /injected_update_failure/
    );

    assert.equal(f.record.status, 'sending');
    assert.equal(f.stats().rollbacks, 1);
});

test('Unknown commit outcome supports safe evidence recovery', async () => {
    for (const committed of [false, true]) {
        const options = {
            commitUnknown: true,
            commitActuallySucceeded: committed
        };

        const f = fixture(options);

        await assert.rejects(
            f.repository.recordNotificationOutcome(
                success
            ),
            /PUBLICATION_COMMIT_OUTCOME_UNKNOWN/
        );

        assert.equal(
            f.record.status,
            committed ? 'sent' : 'sending'
        );

        options.commitUnknown = false;

        const result =
            await f.repository.recordNotificationOutcome(
                success
            );

        assert.equal(result.recorded, true);
        assert.equal(result.advanced, !committed);
        assert.equal(f.record.status, 'sent');

        assert.equal(
            f.stats().updates,
            committed ? 1 : 2
        );
    }
});
