import test from 'node:test';
import assert from 'node:assert/strict';

import { createMailer } from '../../lib/mailer.js';

function fixture({
    deliveryError = null,
    verificationError = null,
    verify = true,
    overrides = {}
} = {}) {
    const calls = [];
    const logs = [];
    const errors = [];
    const configurations = [];

    let verificationCount = 0;

    const env = {
        SMTP_HOST: 'smtp.example.invalid',
        SMTP_PORT: '587',
        SMTP_USER: 'test@example.invalid',
        SMTP_PASS: 'test-password',
        SMTP_FROM: 'notifications@example.invalid',
        ...overrides
    };

    const result = {
        messageId: 'test-message-id',
        accepted: ['recipient@example.invalid'],
        rejected: []
    };

    const mailer = createMailer({
        env,
        verify,

        logger: {
            log: (...args) => logs.push(args),
            error: (...args) => errors.push(args)
        },

        transportFactory: configuration => {
            configurations.push(configuration);

            return {
                verify(callback) {
                    verificationCount++;
                    callback(verificationError);
                },

                async sendMail(message) {
                    calls.push(message);

                    if (deliveryError)
                        throw deliveryError;

                    return result;
                }
            };
        }
    });

    return {
        mailer,
        calls,
        logs,
        errors,
        configurations,
        result,
        verificationCount
    };
}

test('SMTP configuration is preserved', () => {
    const f = fixture();

    assert.deepEqual(f.configurations, [{
        host: 'smtp.example.invalid',
        port: 587,
        secure: false,
        auth: {
            user: 'test@example.invalid',
            pass: 'test-password'
        }
    }]);
});

test('Port 465 enables secure SMTP', () => {
    const f = fixture({
        overrides: { SMTP_PORT: '465' }
    });

    assert.equal(f.configurations[0].port, 465);
    assert.equal(f.configurations[0].secure, true);
});

test('Missing SMTP port defaults to 587', () => {
    const f = fixture({
        overrides: { SMTP_PORT: undefined }
    });

    assert.equal(f.configurations[0].port, 587);
    assert.equal(f.configurations[0].secure, false);
});

test('SMTP verification is performed by default', () => {
    const f = fixture();

    assert.equal(f.verificationCount, 1);

    assert.deepEqual(f.logs, [
        ['[MAIL:verify] SMTP ready']
    ]);
});

test('SMTP verification errors are logged', () => {
    const f = fixture({
        verificationError: new Error('verification failed')
    });

    assert.deepEqual(f.errors, [
        ['[MAIL:verify:error]', 'verification failed']
    ]);
});

test('SMTP verification can be disabled', () => {
    const f = fixture({ verify: false });

    assert.equal(f.verificationCount, 0);
});

test('Legacy sendMail preserves message fields', async () => {
    const f = fixture();

    const result = await f.mailer.sendMail(
        'recipient@example.invalid',
        'Test subject',
        'Test body'
    );

    assert.equal(result, undefined);

    assert.deepEqual(f.calls, [{
        from: 'notifications@example.invalid',
        to: 'recipient@example.invalid',
        subject: 'Test subject',
        text: 'Test body'
    }]);

    assert.deepEqual(f.logs.at(-1), [
        '[MAIL:sent]', 'test-message-id'
    ]);
});

test('Sender falls back to SMTP_USER', async () => {
    const f = fixture({
        overrides: { SMTP_FROM: undefined }
    });

    await f.mailer.sendMail(
        'recipient@example.invalid',
        'Subject',
        'Body'
    );

    assert.equal(
        f.calls[0].from,
        'test@example.invalid'
    );
});

test('Legacy sendMail preserves error handling', async () => {
    const f = fixture({
        deliveryError: new Error('delivery failed')
    });

    const result = await f.mailer.sendMail(
        'recipient@example.invalid',
        'Subject',
        'Body'
    );

    assert.equal(result, undefined);

    assert.deepEqual(f.errors, [
        ['[MAIL:error]', 'delivery failed']
    ]);
});

test('Checked delivery returns SMTP result', async () => {
    const f = fixture();

    const result = await f.mailer.sendMailChecked(
        'recipient@example.invalid',
        'Subject',
        'Body'
    );

    assert.equal(result, f.result);
    assert.equal(f.calls.length, 1);
});

test('Checked delivery propagates SMTP failure', async () => {
    const error = new Error('delivery failed');

    const f = fixture({
        deliveryError: error
    });

    await assert.rejects(
        f.mailer.sendMailChecked(
            'recipient@example.invalid',
            'Subject',
            'Body'
        ),
        actual => actual === error
    );

    assert.equal(f.calls.length, 1);
});

test('Both interfaces share one underlying transport', async () => {
    const f = fixture();

    await f.mailer.sendMail(
        'recipient@example.invalid',
        'Legacy',
        'Body'
    );

    await f.mailer.sendMailChecked(
        'recipient@example.invalid',
        'Checked',
        'Body'
    );

    assert.equal(f.configurations.length, 1);
    assert.equal(f.calls.length, 2);
});
