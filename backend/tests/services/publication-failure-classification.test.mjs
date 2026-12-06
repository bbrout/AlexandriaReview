import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
    JournalHttpError
} from '../../lib/publication/http.js';

import {
    classifyPublicationFailure
} from '../../lib/publication/failure-classification.js';

import {
    DELIVERY_FAILURE_CODE
} from '../../lib/publication/retry-policy.js';

for (const code of [
    'journal_request_timeout',
    'journal_transport_failure',
    'journal_response_read_failure'
]) {
    test('Read failure retry: ' + code, () => {
        const error = new JournalHttpError(code);

        const result =
            classifyPublicationFailure(error);

        assert.equal(result.action, 'retry_delivery');

        assert.equal(
            result.suspension.errorCode,
            DELIVERY_FAILURE_CODE
        );

        assert.equal(
            result.suspension.status,
            'retry_pending'
        );
    });

    test('Uncertain mutation: ' + code, () => {
        const error = new JournalHttpError(code, {
            outcomeUnknown: true
        });

        const result =
            classifyPublicationFailure(error);

        assert.equal(result.action, 'reconcile');
        assert.equal(result.suspension.status, 'blocked');

        assert.notEqual(
            result.suspension.errorCode,
            DELIVERY_FAILURE_CODE
        );
    });
}

for (const status of [
    408, 429, 500, 502, 503, 504
]) {
    test('Transient read HTTP ' + status, () => {
        const result = classifyPublicationFailure(
            new JournalHttpError(
                'journal_http_failure',
                { status }
            )
        );

        assert.equal(result.action, 'retry_delivery');
    });

    test('Uncertain write HTTP ' + status, () => {
        const result = classifyPublicationFailure(
            new JournalHttpError(
                'journal_http_failure',
                {
                    status,
                    outcomeUnknown: true
                }
            )
        );

        assert.equal(result.action, 'reconcile');
    });
}

for (const status of [
    400, 401, 403, 404, 409, 422
]) {
    test('Nontransient HTTP ' + status, () => {
        const result = classifyPublicationFailure(
            new JournalHttpError(
                'journal_http_failure',
                { status }
            )
        );

        assert.equal(result.action, 'block');
    });
}

for (const code of [
    'publication_security_not_cleared',
    'publication_completion_checksum_conflict',
    'publication_execution_identity_mismatch',
    'publication_execution_lease_lost',
    'public_pdf_integrity_conflict',
    'public_package_untrusted_url',
    'journal_invalid_json',
    'journal_redirect_rejected',
    'invalid_journal_token'
]) {
    test('Fail closed: ' + code, () => {
        const error = Object.assign(
            new Error(code),
            { code }
        );

        const result =
            classifyPublicationFailure(error);

        assert.equal(result.action, 'block');

        assert.notEqual(
            result.suspension.errorCode,
            DELIVERY_FAILURE_CODE
        );
    });
}

test('Uncertain commit preserves state', () => {
    const result = classifyPublicationFailure({
        code: 'PUBLICATION_COMMIT_OUTCOME_UNKNOWN'
    });

    assert.equal(result.action, 'preserve');
    assert.equal(result.suspension, null);
});

test('Uncertain OJS identity creation requires recovery', () => {
    const result = classifyPublicationFailure({
        code: 'ojs_invalid_submission_creation_response',
        outcomeUnknown: true
    });

    assert.equal(result.action, 'reconcile');
});

test('Unknown error fails closed', () => {
    assert.equal(
        classifyPublicationFailure(
            new Error('unexpected')
        ).action,
        'block'
    );
});

test('Production executor uses classification', () => {
    const source = fs.readFileSync(
        new URL(
            '../../lib/publication/execute-publication.js',
            import.meta.url
        ),
        'utf8'
    );

    assert.match(
        source,
        /classifyPublicationFailure\(error\)/
    );

    assert.match(
        source,
        /await repository\.suspendJob\(\s*jobId,\s*token,\s*failure\.suspension/
    );
});

test('Production database uses UTC conversion', () => {
    const source = fs.readFileSync(
        new URL('../../server.js', import.meta.url),
        'utf8'
    );

    const start = source.indexOf(
        'const db = mysql.createPool({'
    );

    const end = source.indexOf('});', start);

    assert.match(
        source.slice(start, end),
        /timezone:\s*'Z'/
    );
});
