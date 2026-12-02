import assert from 'node:assert/strict';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

let passed = 0;

async function test(name, operation) {
    await operation();
    passed++;
    console.log(`PASS: ${name}`);
}

const input = {
    integrationIdentifier: 'ar-contract-test-6',
    sectionId: 1,
    locale: 'en'
};

const capabilities = {
    integration: 'alexandriaReview',
    protocol_version: 1,
    capabilities: {
        handshake: true,
        galley_schema_extension: true,
        galley_creation: true,
        galley_attachment: true,
        galley_checksum: true,
        idempotent_galley_creation: true,
        idempotent_galley_attachment: true,
        idempotent_submission_creation: true,
        automated_publication: false
    }
};

const created = {
    ar_identifier: input.integrationIdentifier,
    submission_id: 101,
    publication_id: 202,
    created: true
};

const recovered = {
    ...created,
    created: false
};

function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json'
        }
    });
}

function fixture({
    capabilityData = capabilities,
    responseData = created,
    responseStatus = 201,
    failure = null
} = {}) {
    const calls = [];

    const adapter = createOjsAdapter({
        baseUrl: 'https://example.invalid/journal',
        token: 'test-token',
        fetchImpl: async (url, options) => {
            calls.push({
                url: String(url),
                method: options.method,
                headers: new Headers(options.headers),
                body: options.body
            });

            if (calls.length === 1) {
                return json(capabilityData);
            }

            if (failure) {
                throw failure;
            }

            return json(responseData, responseStatus);
        }
    });

    return { adapter, calls };
}

function errorCode(code) {
    return error => error.code === code ||
        error.message === code;
}

console.log('=== SUCCESSFUL SUBMISSION OPERATIONS ===');

await test('Initial creation normalized correctly', async () => {
    const { adapter } = fixture();

    assert.deepEqual(
        await adapter.createSubmission(input),
        {
            integrationIdentifier: input.integrationIdentifier,
            remoteSubmissionId: '101',
            remotePublicationId: '202',
            created: true,
            recovered: false
        }
    );
});

await test('Committed submission recovery normalized', async () => {
    const { adapter } = fixture({
        responseData: recovered,
        responseStatus: 200
    });

    assert.deepEqual(
        await adapter.createSubmission(input),
        {
            integrationIdentifier: input.integrationIdentifier,
            remoteSubmissionId: '101',
            remotePublicationId: '202',
            created: false,
            recovered: true
        }
    );
});

await test('Returned result is immutable', async () => {
    const { adapter } = fixture();

    assert.ok(Object.isFrozen(
        await adapter.createSubmission(input)
    ));
});

await test('Capability handshake precedes creation', async () => {
    const { adapter, calls } = fixture();

    await adapter.createSubmission(input);

    assert.equal(calls.length, 2);

    assert.equal(calls[0].method, 'GET');
    assert.equal(
        calls[0].url,
        'https://example.invalid/journal/api/v1/submissions/ar-capabilities'
    );

    assert.equal(calls[1].method, 'POST');
    assert.equal(
        calls[1].url,
        'https://example.invalid/journal/api/v1/submissions/ar-create'
    );
});

await test('Exact submission request payload', async () => {
    const { adapter, calls } = fixture();

    await adapter.createSubmission(input);

    assert.deepEqual(JSON.parse(calls[1].body), {
        ar_identifier: input.integrationIdentifier,
        sectionId: input.sectionId,
        locale: input.locale
    });
});

await test('Authentication preserved on both requests', async () => {
    const { adapter, calls } = fixture();

    await adapter.createSubmission(input);

    for (const call of calls) {
        assert.equal(
            call.headers.get('authorization'),
            'Bearer test-token'
        );
    }
});

await test('Journal-specific section and locale preserved', async () => {
    const { adapter, calls } = fixture();

    await adapter.createSubmission({
        ...input,
        sectionId: 17,
        locale: 'fr_CA'
    });

    const payload = JSON.parse(calls[1].body);

    assert.equal(payload.sectionId, 17);
    assert.equal(payload.locale, 'fr_CA');
});

console.log('\n=== INVALID INPUT REJECTION ===');

const invalidInputs = [
    ['Missing parameters', {}],
    ['Missing identifier', {...input, integrationIdentifier: undefined}],
    ['Empty identifier', {...input, integrationIdentifier: ''}],
    ['Identifier with spaces', {...input, integrationIdentifier: 'bad id'}],
    ['Identifier too long', {...input, integrationIdentifier: 'a'.repeat(129)}],
    ['Numeric identifier', {...input, integrationIdentifier: 123}],
    ['Missing section', {...input, sectionId: undefined}],
    ['Zero section', {...input, sectionId: 0}],
    ['Negative section', {...input, sectionId: -1}],
    ['Fractional section', {...input, sectionId: 1.5}],
    ['String section', {...input, sectionId: '1'}],
    ['Unsafe section integer', {...input, sectionId: Number.MAX_SAFE_INTEGER + 1}],
    ['Missing locale', {...input, locale: undefined}],
    ['Empty locale', {...input, locale: ''}],
    ['Invalid locale', {...input, locale: 'en!'}],
    ['Locale too long', {...input, locale: 'a'.repeat(15)}]
];

for (const [name, value] of invalidInputs) {
    await test(name, async () => {
        const { adapter, calls } = fixture();

        await assert.rejects(
            () => adapter.createSubmission(value),
            errorCode('ojs_invalid_submission_parameters')
        );

        assert.equal(calls.length, 0);
    });
}

console.log('\n=== CAPABILITY ENFORCEMENT ===');

for (const name of [
    'idempotent_submission_creation',
    'galley_creation',
    'galley_attachment',
    'galley_checksum'
]) {
    await test(`Unavailable capability: ${name}`, async () => {
        const { adapter, calls } = fixture({
            capabilityData: {
                ...capabilities,
                capabilities: {
                    ...capabilities.capabilities,
                    [name]: false
                }
            }
        });

        await assert.rejects(
            () => adapter.createSubmission(input),
            errorCode('ojs_submission_recovery_unavailable')
        );

        assert.equal(calls.length, 1);
    });
}

await test('Missing recovery capability fails closed', async () => {
    const flags = {...capabilities.capabilities};

    delete flags.idempotent_submission_creation;

    const { adapter, calls } = fixture({
        capabilityData: {
            ...capabilities,
            capabilities: flags
        }
    });

    await assert.rejects(
        () => adapter.createSubmission(input),
        errorCode('ojs_submission_recovery_unavailable')
    );

    assert.equal(calls.length, 1);
});

console.log('\n=== RESPONSE INTEGRITY ===');

const invalidResponses = [
    ['Wrong integration identifier', {...created, ar_identifier: 'wrong'}, 201],
    ['Missing integration identifier', {...created, ar_identifier: undefined}, 201],
    ['Missing submission ID', {...created, submission_id: undefined}, 201],
    ['Zero submission ID', {...created, submission_id: 0}, 201],
    ['Negative submission ID', {...created, submission_id: -1}, 201],
    ['Fractional submission ID', {...created, submission_id: 1.5}, 201],
    ['String submission ID', {...created, submission_id: '101'}, 201],
    ['Unsafe submission ID', {...created, submission_id: Number.MAX_SAFE_INTEGER + 1}, 201],
    ['Missing publication ID', {...created, publication_id: undefined}, 201],
    ['Zero publication ID', {...created, publication_id: 0}, 201],
    ['Negative publication ID', {...created, publication_id: -1}, 201],
    ['String publication ID', {...created, publication_id: '202'}, 201],
    ['Missing creation flag', {...created, created: undefined}, 201],
    ['Nonboolean creation flag', {...created, created: 'true'}, 201],
    ['HTTP 201 with recovery flag', recovered, 201],
    ['HTTP 200 with creation flag', created, 200],
    ['Unexpected successful HTTP status', created, 202],
    ['Array response', [], 201],
    ['Empty object response', {}, 201]
];

for (const [name, responseData, responseStatus] of invalidResponses) {
    await test(name, async () => {
        const { adapter, calls } = fixture({
            responseData,
            responseStatus
        });

        await assert.rejects(
            () => adapter.createSubmission(input),
            error =>
                errorCode(
                    'ojs_invalid_submission_creation_response'
                )(error) &&
                error.outcomeUnknown === true
        );

        assert.equal(calls.length, 2);
    });
}

console.log('\n=== COMMUNICATION FAILURE HANDLING ===');

await test('Identity conflict propagated without retry', async () => {
    const { adapter, calls } = fixture({
        responseData: {error: 'identity conflict'},
        responseStatus: 409
    });

    await assert.rejects(
        () => adapter.createSubmission(input),
        error => error.status === 409
    );

    assert.equal(calls.length, 2);
});

await test('Transport failure preserves uncertain outcome', async () => {
    const { adapter, calls } = fixture({
        failure: new Error('Simulated connection loss')
    });

    await assert.rejects(
        () => adapter.createSubmission(input),
        error =>
            error.code === 'journal_transport_failure' &&
            error.outcomeUnknown === true
    );

    assert.equal(calls.length, 2);
});

await test('Journal server failure does not trigger automatic retry', async () => {
    const { adapter, calls } = fixture({
        responseData: {error: 'server failure'},
        responseStatus: 500
    });

    await assert.rejects(
        () => adapter.createSubmission(input),
        error => error.status === 500
    );

    assert.equal(calls.length, 2);
});

console.log(`\nALL ${passed} OJS SUBMISSION ADAPTER TESTS PASSED`);
