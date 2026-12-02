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

const identity = {
    remoteSubmissionId: '101',
    remotePublicationId: '202',
    locale: 'en'
};

const metadata = {
    title: 'Galactic Rotation Curves',
    abstract: 'First paragraph.\n\nSecond paragraph.',
    keywords: ['Science', 'Astronomy', 'Galaxies'],
    sectionId: 7
};

const input = {
    ...identity,
    metadata
};

const blank = {
    id: 202,
    submissionId: 101,
    sectionId: 7,
    title: {},
    abstract: {},
    keywords: {}
};

const complete = {
    id: 202,
    submissionId: 101,
    sectionId: 7,
    title: {en: metadata.title},
    abstract: {en: metadata.abstract},
    keywords: {en: metadata.keywords}
};

function response(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json'
        }
    });
}

function fixture(sequence) {
    const calls = [];

    const adapter = createOjsAdapter({
        baseUrl: 'https://example.invalid/journal',
        token: 'test-token',
        fetchImpl: async (url, options) => {
            const index = calls.length;

            calls.push({
                url: String(url),
                method: options.method,
                headers: new Headers(options.headers),
                body: options.body
            });

            if (index >= sequence.length) {
                throw new Error('Unexpected additional request');
            }

            const item = sequence[index];

            if (item instanceof Error) {
                throw item;
            }

            return response(
                item.data,
                item.status ?? 200
            );
        }
    });

    return {adapter, calls};
}

function code(expected, unknown = false) {
    return error =>
        error.code === expected &&
        (!unknown || error.outcomeUnknown === true);
}

console.log('=== INDEPENDENT METADATA RETRIEVAL ===');

await test('Remote metadata normalized correctly', async () => {
    const {adapter, calls} = fixture([
        {data: complete}
    ]);

    assert.deepEqual(
        await adapter.readMetadata(identity),
        {
            ...identity,
            ...metadata
        }
    );

    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GET');
});

await test('Blank publication metadata supported', async () => {
    const {adapter} = fixture([{data: blank}]);

    const result = await adapter.readMetadata(identity);

    assert.equal(result.title, '');
    assert.equal(result.abstract, '');
    assert.deepEqual(result.keywords, []);
});

await test('Retrieved metadata immutable', async () => {
    const {adapter} = fixture([{data: complete}]);

    const result = await adapter.readMetadata(identity);

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.keywords));
});

await test('Exact remote publication endpoint', async () => {
    const {adapter, calls} = fixture([{data: complete}]);

    await adapter.readMetadata(identity);

    assert.equal(
        calls[0].url,
        'https://example.invalid/journal/api/v1/submissions/101/publications/202'
    );
});

await test('Authentication preserved', async () => {
    const {adapter, calls} = fixture([{data: complete}]);

    await adapter.readMetadata(identity);

    assert.equal(
        calls[0].headers.get('authorization'),
        'Bearer test-token'
    );
});

console.log('\n=== INVALID IDENTITY AND LOCALE ===');

for (const [name, override, expected] of [
    ['Missing submission ID',
        {remoteSubmissionId: undefined},
        'ojs_invalid_metadata_identity'],
    ['Zero submission ID',
        {remoteSubmissionId: '0'},
        'ojs_invalid_metadata_identity'],
    ['Numeric submission ID',
        {remoteSubmissionId: 101},
        'ojs_invalid_metadata_identity'],
    ['Submission path traversal',
        {remoteSubmissionId: '../101'},
        'ojs_invalid_metadata_identity'],
    ['Unsafe submission ID',
        {remoteSubmissionId: '9007199254740992'},
        'ojs_invalid_metadata_identity'],
    ['Missing publication ID',
        {remotePublicationId: undefined},
        'ojs_invalid_metadata_identity'],
    ['Negative publication ID',
        {remotePublicationId: '-202'},
        'ojs_invalid_metadata_identity'],
    ['Missing locale',
        {locale: undefined},
        'ojs_invalid_metadata_locale'],
    ['Invalid locale',
        {locale: 'en!'},
        'ojs_invalid_metadata_locale']
]) {
    await test(name, async () => {
        const {adapter, calls} = fixture([]);

        await assert.rejects(
            () => adapter.readMetadata({
                ...identity,
                ...override
            }),
            code(expected)
        );

        assert.equal(calls.length, 0);
    });
}

console.log('\n=== INVALID REMOTE METADATA ===');

for (const [name, data] of [
    ['Wrong publication identity',
        {...complete, id: 203}],
    ['Wrong submission identity',
        {...complete, submissionId: 102}],
    ['Missing publication identity',
        {...complete, id: undefined}],
    ['Missing submission identity',
        {...complete, submissionId: undefined}],
    ['Invalid section',
        {...complete, sectionId: 0}],
    ['String section',
        {...complete, sectionId: '7'}],
    ['Invalid title',
        {...complete, title: {en: 123}}],
    ['Invalid abstract',
        {...complete, abstract: {en: []}}],
    ['Invalid keyword collection',
        {...complete, keywords: {en: 'Science'}}],
    ['Invalid keyword member',
        {...complete, keywords: {en: [123]}}],
    ['Array response', []],
    ['Empty response object', {}]
]) {
    await test(name, async () => {
        const {adapter} = fixture([{data}]);

        await assert.rejects(
            () => adapter.readMetadata(identity),
            code('ojs_invalid_metadata_readback')
        );
    });
}

console.log('\n=== INVALID PREPARED METADATA ===');

for (const [name, value] of [
    ['Missing metadata', null],
    ['Empty title', {...metadata, title: ''}],
    ['Whitespace title', {...metadata, title: ' '}],
    ['Numeric title', {...metadata, title: 123}],
    ['Empty abstract', {...metadata, abstract: ''}],
    ['Missing keywords', {...metadata, keywords: undefined}],
    ['Invalid keywords', {...metadata, keywords: 'Science'}],
    ['Duplicate keywords',
        {...metadata, keywords: ['Science', 'Science']}],
    ['Empty keyword', {...metadata, keywords: ['']}],
    ['Numeric keyword', {...metadata, keywords: [123]}],
    ['Zero section', {...metadata, sectionId: 0}],
    ['String section', {...metadata, sectionId: '7'}]
]) {
    await test(name, async () => {
        const {adapter, calls} = fixture([]);

        await assert.rejects(
            () => adapter.deliverMetadata({
                ...identity,
                metadata: value
            }),
            code('ojs_invalid_metadata_parameters')
        );

        assert.equal(calls.length, 0);
    });
}

console.log('\n=== DELIVERY AND RECOVERY ===');

await test('New metadata delivered and independently verified', async () => {
    const {adapter, calls} = fixture([
        {data: blank},
        {data: complete},
        {data: complete}
    ]);

    const result = await adapter.deliverMetadata(input);

    assert.equal(result.verified, true);
    assert.equal(result.updated, true);

    assert.deepEqual(
        calls.map(call => call.method),
        ['GET', 'PUT', 'GET']
    );
});

await test('Exact localized update payload', async () => {
    const {adapter, calls} = fixture([
        {data: blank},
        {data: complete},
        {data: complete}
    ]);

    await adapter.deliverMetadata(input);

    assert.deepEqual(JSON.parse(calls[1].body), {
        title: {en: metadata.title},
        abstract: {en: metadata.abstract},
        keywords: {en: metadata.keywords},
        sectionId: metadata.sectionId
    });
});

await test('Existing metadata recovered without update', async () => {
    const {adapter, calls} = fixture([
        {data: complete}
    ]);

    const result = await adapter.deliverMetadata(input);

    assert.equal(result.verified, true);
    assert.equal(result.updated, false);
    assert.equal(calls.length, 1);
});

await test('Keyword order does not cause redundant update', async () => {
    const {adapter, calls} = fixture([
        {
            data: {
                ...complete,
                keywords: {
                    en: [...metadata.keywords].reverse()
                }
            }
        }
    ]);

    const result = await adapter.deliverMetadata(input);

    assert.equal(result.updated, false);
    assert.equal(calls.length, 1);
});

await test('Different section corrected and verified', async () => {
    const {adapter, calls} = fixture([
        {data: {...complete, sectionId: 12}},
        {data: complete},
        {data: complete}
    ]);

    const result = await adapter.deliverMetadata(input);

    assert.equal(result.sectionId, 7);
    assert.equal(result.updated, true);
    assert.equal(calls.length, 3);
});

await test('Unacceptable section preserved', async () => {
    const expected = {...metadata, sectionId: 12};
    const remote = {...complete, sectionId: 12};

    const {adapter, calls} = fixture([
        {data: blank},
        {data: remote},
        {data: remote}
    ]);

    const result = await adapter.deliverMetadata({
        ...identity,
        metadata: expected
    });

    assert.equal(result.sectionId, 12);
    assert.equal(JSON.parse(calls[1].body).sectionId, 12);
});

await test('Journal locale is not hard-coded', async () => {
    const remote = {
        ...complete,
        title: {fr_CA: metadata.title},
        abstract: {fr_CA: metadata.abstract},
        keywords: {fr_CA: metadata.keywords}
    };

    const {adapter, calls} = fixture([
        {data: blank},
        {data: remote},
        {data: remote}
    ]);

    const result = await adapter.deliverMetadata({
        ...input,
        locale: 'fr_CA'
    });

    assert.equal(result.locale, 'fr_CA');

    assert.deepEqual(
        JSON.parse(calls[1].body).title,
        {fr_CA: metadata.title}
    );
});

await test('Delivery result immutable', async () => {
    const {adapter} = fixture([{data: complete}]);

    const result = await adapter.deliverMetadata(input);

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.keywords));
});

console.log('\n=== INDEPENDENT VERIFICATION FAILURES ===');

for (const [name, data] of [
    ['Title mismatch',
        {...complete, title: {en: 'Different title'}}],
    ['Abstract mismatch',
        {...complete, abstract: {en: 'Different abstract'}}],
    ['Section mismatch',
        {...complete, sectionId: 12}],
    ['Missing keyword',
        {...complete, keywords: {en: ['Science']}}],
    ['Additional keyword',
        {
            ...complete,
            keywords: {
                en: [...metadata.keywords, 'Unexpected']
            }
        }],
    ['Duplicate remote keyword',
        {
            ...complete,
            keywords: {
                en: ['Science', 'Science', 'Galaxies']
            }
        }]
]) {
    await test(name, async () => {
        const {adapter, calls} = fixture([
            {data: blank},
            {data: complete},
            {data}
        ]);

        await assert.rejects(
            () => adapter.deliverMetadata(input),
            code('ojs_metadata_verification_mismatch', true)
        );

        assert.equal(calls.length, 3);
    });
}

await test('Wrong readback identity prevents completion', async () => {
    const {adapter, calls} = fixture([
        {data: blank},
        {data: complete},
        {data: {...complete, id: 999}}
    ]);

    await assert.rejects(
        () => adapter.deliverMetadata(input),
        code('ojs_metadata_verification_failed', true)
    );

    assert.equal(calls.length, 3);
});

await test('Unexpected update status fails closed', async () => {
    const {adapter, calls} = fixture([
        {data: blank},
        {data: complete, status: 202}
    ]);

    await assert.rejects(
        () => adapter.deliverMetadata(input),
        code('ojs_unexpected_metadata_update_status', true)
    );

    assert.equal(calls.length, 2);
});

console.log('\n=== COMMUNICATION FAILURE RECOVERY ===');

await test('Initial read failure prevents mutation', async () => {
    const {adapter, calls} = fixture([
        new Error('Initial read failed')
    ]);

    await assert.rejects(
        () => adapter.deliverMetadata(input),
        code('journal_transport_failure')
    );

    assert.equal(calls.length, 1);
});

await test('Lost update response preserves uncertainty', async () => {
    const {adapter, calls} = fixture([
        {data: blank},
        new Error('Update response lost')
    ]);

    await assert.rejects(
        () => adapter.deliverMetadata(input),
        code('journal_transport_failure', true)
    );

    assert.equal(calls.length, 2);
});

await test('Lost verification response preserves uncertainty', async () => {
    const {adapter, calls} = fixture([
        {data: blank},
        {data: complete},
        new Error('Verification response lost')
    ]);

    await assert.rejects(
        () => adapter.deliverMetadata(input),
        code('ojs_metadata_verification_failed', true)
    );

    assert.equal(calls.length, 3);
});

await test('Interrupted delivery recovered on subsequent execution', async () => {
    const {adapter, calls} = fixture([
        {data: blank},
        new Error('Committed update response lost'),
        {data: complete}
    ]);

    await assert.rejects(
        () => adapter.deliverMetadata(input),
        code('journal_transport_failure', true)
    );

    const recovered = await adapter.deliverMetadata(input);

    assert.equal(recovered.verified, true);
    assert.equal(recovered.updated, false);

    assert.deepEqual(
        calls.map(call => call.method),
        ['GET', 'PUT', 'GET']
    );
});

console.log(`\nALL ${passed} OJS METADATA DELIVERY TESTS PASSED`);
