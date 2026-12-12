import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createNotificationService
} from '../../lib/services/notification-service.js';

const claim = Object.freeze({
    id: '101',
    publicationJobId: '6',
    role: 'reviewer',
    recipient: 'reviewer@example.invalid',
    subject: 'Publication notification',
    body: 'Verified publication details',
    attemptToken:
        '12345678-1234-4123-8123-123456789abc',
    attemptCount: 1
});

const accepted = {
    accepted: [claim.recipient],
    rejected: [],
    messageId: '<notification@example.invalid>'
};

function fixture(options = {}) {
    const calls = [];
    const evidence = [];

    let reserved = false;
    let transmissions = 0;
    let recordings = 0;

    const service = createNotificationService({
        repository: {
            async claimNotification() {
                calls.push('claim');

                if (options.claimError) {
                    throw new Error(
                        'PUBLICATION_COMMIT_OUTCOME_UNKNOWN'
                    );
                }

                if (options.empty || reserved) {
                    return null;
                }

                reserved = true;

                return claim;
            },

            async recordNotificationOutcome(value) {
                calls.push('record');

                recordings++;
                evidence.push(value);

                if (
                    recordings <=
                    (options.recordFailures ?? 0)
                ) {
                    throw new Error(
                        'injected_recording_failure'
                    );
                }

                if (options.invalidConfirmation) {
                    return {
                        recorded: false
                    };
                }

                if (options.conflictingConfirmation) {
                    return {
                        recorded: true,
                        status: 'failed'
                    };
                }

                return {
                    recorded: true,
                    advanced: true,
                    status: value.status
                };
            }
        },

        async sendMailChecked(...args) {
            calls.push('send');

            transmissions++;

            assert.equal(reserved, true);

            assert.deepEqual(args, [
                claim.recipient,
                claim.subject,
                claim.body
            ]);

            if (options.smtpError) {
                throw new Error(
                    'injected_smtp_failure'
                );
            }

            return Object.hasOwn(options, 'response')
                ? options.response
                : accepted;
        }
    });

    return {
        service,
        calls,
        evidence,
        stats: () => ({
            transmissions,
            recordings
        })
    };
}

test('Successful delivery records SMTP acceptance', async () => {
    const f = fixture();

    const result =
        await f.service.deliverNext();

    assert.deepEqual(result, {
        processed: true,
        notificationId: claim.id,
        publicationJobId: claim.publicationJobId,
        role: claim.role,
        status: 'sent'
    });

    assert.deepEqual(f.evidence[0], {
        id: claim.id,
        attemptToken: claim.attemptToken,
        status: 'sent',
        messageId: accepted.messageId
    });

    assert.deepEqual(f.calls, [
        'claim', 'send', 'record'
    ]);
});

test('Empty queue sends no email', async () => {
    const f = fixture({ empty: true });

    assert.deepEqual(
        await f.service.deliverNext(),
        { processed: false }
    );

    assert.equal(f.stats().transmissions, 0);
    assert.equal(f.stats().recordings, 0);
});

test('Uncertain reservation commit prevents transmission', async () => {
    const f = fixture({ claimError: true });

    await assert.rejects(
        f.service.deliverNext(),
        /PUBLICATION_COMMIT_OUTCOME_UNKNOWN/
    );

    assert.equal(f.stats().transmissions, 0);
    assert.equal(f.stats().recordings, 0);
});

test('Definitive recipient rejection records failure', async () => {
    const f = fixture({
        response: {
            accepted: [],
            rejected: [claim.recipient]
        }
    });

    const result =
        await f.service.deliverNext();

    assert.equal(result.status, 'failed');

    assert.equal(
        f.evidence[0].errorCode,
        'smtp_recipient_rejected'
    );
});

test('SMTP exception records uncertain outcome', async () => {
    const f = fixture({ smtpError: true });

    const result =
        await f.service.deliverNext();

    assert.equal(result.status, 'uncertain');

    assert.equal(
        f.evidence[0].errorCode,
        'smtp_outcome_unknown'
    );

    assert.equal(f.stats().transmissions, 1);
});

test('Unexpected accepted recipient is uncertain', async () => {
    const f = fixture({
        response: {
            ...accepted,
            accepted: ['other@example.invalid']
        }
    });

    assert.equal(
        (await f.service.deliverNext()).status,
        'uncertain'
    );
});

test('Multiple accepted recipients are uncertain', async () => {
    const f = fixture({
        response: {
            ...accepted,
            accepted: [
                claim.recipient,
                'other@example.invalid'
            ]
        }
    });

    assert.equal(
        (await f.service.deliverNext()).status,
        'uncertain'
    );
});

test('Mixed acceptance and rejection is uncertain', async () => {
    const f = fixture({
        response: {
            ...accepted,
            rejected: [claim.recipient]
        }
    });

    assert.equal(
        (await f.service.deliverNext()).status,
        'uncertain'
    );
});

test('Pending SMTP recipients are uncertain', async () => {
    const f = fixture({
        response: {
            ...accepted,
            pending: [claim.recipient]
        }
    });

    assert.equal(
        (await f.service.deliverNext()).status,
        'uncertain'
    );
});

test('Explicit empty pending list permits success', async () => {
    const f = fixture({
        response: {
            ...accepted,
            pending: []
        }
    });

    assert.equal(
        (await f.service.deliverNext()).status,
        'sent'
    );
});

test('Invalid pending evidence is uncertain', async () => {
    const f = fixture({
        response: {
            ...accepted,
            pending: null
        }
    });

    assert.equal(
        (await f.service.deliverNext()).status,
        'uncertain'
    );
});

test('Missing or malformed SMTP response is uncertain', async () => {
    for (const response of [
        undefined,
        null,
        {},
        {
            accepted: [claim.recipient],
            messageId: accepted.messageId
        },
        {
            rejected: [],
            messageId: accepted.messageId
        }
    ]) {
        const f = fixture({ response });

        assert.equal(
            (await f.service.deliverNext()).status,
            'uncertain'
        );
    }
});

test('Invalid message identifiers prevent sent outcome', async () => {
    for (const messageId of [
        undefined,
        null,
        '',
        '   ',
        'a'.repeat(256),
        'message\nidentifier',
        'message\0identifier'
    ]) {
        const f = fixture({
            response: {
                ...accepted,
                messageId
            }
        });

        assert.equal(
            (await f.service.deliverNext()).status,
            'uncertain'
        );
    }
});

test('Rejection of unexpected recipient is uncertain', async () => {
    const f = fixture({
        response: {
            accepted: [],
            rejected: ['other@example.invalid']
        }
    });

    assert.equal(
        (await f.service.deliverNext()).status,
        'uncertain'
    );
});

test('Recording failure retries evidence without resending', async () => {
    const f = fixture({
        recordFailures: 1
    });

    const result =
        await f.service.deliverNext();

    assert.equal(result.status, 'sent');

    assert.deepEqual(f.calls, [
        'claim', 'send', 'record', 'record'
    ]);

    assert.equal(f.stats().transmissions, 1);
    assert.equal(f.stats().recordings, 2);

    assert.strictEqual(
        f.evidence[0],
        f.evidence[1]
    );

    assert.ok(Object.isFrozen(f.evidence[0]));
});

test('Uncertain evidence can be persisted again safely', async () => {
    const f = fixture({
        smtpError: true,
        recordFailures: 1
    });

    assert.equal(
        (await f.service.deliverNext()).status,
        'uncertain'
    );

    assert.equal(f.stats().transmissions, 1);
    assert.equal(f.stats().recordings, 2);

    assert.strictEqual(
        f.evidence[0],
        f.evidence[1]
    );
});

test('Persistent recording failure never retransmits', async () => {
    const f = fixture({
        recordFailures: 2
    });

    await assert.rejects(
        f.service.deliverNext(),
        error =>
            error.code ===
                'notification_outcome_persistence_failed' &&
            error.notificationId === claim.id
    );

    assert.equal(f.stats().transmissions, 1);
    assert.equal(f.stats().recordings, 2);

    assert.deepEqual(
        await f.service.deliverNext(),
        { processed: false }
    );

    assert.equal(f.stats().transmissions, 1);
});

test('Invalid outcome confirmation fails closed', async () => {
    const f = fixture({
        invalidConfirmation: true
    });

    await assert.rejects(
        f.service.deliverNext(),
        /notification_outcome_confirmation_invalid/
    );

    assert.equal(f.stats().transmissions, 1);
});

test('Conflicting outcome confirmation fails closed', async () => {
    const f = fixture({
        conflictingConfirmation: true
    });

    await assert.rejects(
        f.service.deliverNext(),
        /notification_outcome_confirmation_invalid/
    );

    assert.equal(f.stats().transmissions, 1);
});

test('Repeated delivery cannot resend reserved record', async () => {
    const f = fixture();

    await f.service.deliverNext();

    assert.deepEqual(
        await f.service.deliverNext(),
        { processed: false }
    );

    assert.equal(f.stats().transmissions, 1);
});

test('Delivery result excludes private message content', async () => {
    const f = fixture();

    const result =
        await f.service.deliverNext();

    for (const key of [
        'recipient',
        'subject',
        'body',
        'attemptToken',
        'messageId'
    ]) {
        assert.equal(
            Object.hasOwn(result, key),
            false
        );
    }

    assert.ok(Object.isFrozen(result));
});

test('Missing dependencies are rejected', () => {
    assert.throws(
        () => createNotificationService(),
        /notification_service_dependencies_invalid/
    );

    assert.throws(
        () => createNotificationService({
            repository: {},
            sendMailChecked: async () => {}
        }),
        /notification_service_dependencies_invalid/
    );
});
