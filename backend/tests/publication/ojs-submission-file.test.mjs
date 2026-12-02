import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    createOjsAdapter,
    validateOjsCapabilities
} from '../../lib/publication/adapters/ojs.js';

const pdf = Buffer.from('%PDF-1.4\nAdapter test fixture\n');

const sha256 = createHash('sha256')
    .update(pdf).digest('hex');

const input = {
    integrationIdentifier: 'ar-test-file',
    remoteSubmissionId: '49',
    remotePublicationId: '49',
    pdf,
    sha256,
    bytes: pdf.length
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
        submission_file_attachment: true,
        submission_file_checksum: true,
        idempotent_submission_file_attachment: true,
        automated_publication: true
    }
};

const created = {
    ar_identifier: input.integrationIdentifier,
    submission_id: 49,
    publication_id: 49,
    submission_file_id: 150,
    file_id: 112,
    sha256,
    bytes: pdf.length,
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

function fixture(sequence = [], overrides = {}) {
    const queue = [...sequence];
    const calls = [];

    const adapter = createOjsAdapter({
        baseUrl: 'https://journal.example/index.php/test',
        token: 'private-test-token',
        fetchImpl: async (url, options) => {
            calls.push({ url, options });

            assert.ok(queue.length, 'Unexpected HTTP request');

            const next = queue.shift();

            return typeof next === 'function'
                ? next(url, options)
                : next;
        },
        ...overrides
    });

    return { adapter, calls, queue };
}

function code(expected, unknown = false) {
    return error =>
        error.code === expected &&
        Boolean(error.outcomeUnknown) === unknown;
}

let passed = 0;

async function test(name, operation) {
    await operation();
    passed++;
    console.log('PASS: ' + name);
}

console.log('=== CAPABILITY ENFORCEMENT ===');

await test('Complete capabilities recognized', async () => {
    const result = validateOjsCapabilities(capabilities);

    assert.equal(result.submissionFileOperationsReady, true);
    assert.equal(result.automatedPublicationReady, true);
});

for (const name of [
    'idempotent_submission_creation',
    'submission_file_attachment',
    'submission_file_checksum',
    'idempotent_submission_file_attachment'
]) {
    await test('Missing capability: ' + name, async () => {
        const data = structuredClone(capabilities);
        delete data.capabilities[name];

        const result = validateOjsCapabilities(data);

        assert.equal(result.submissionFileOperationsReady, false);
        assert.equal(result.automatedPublicationReady, false);
        assert.equal(result.galleyOperationsReady, true);

        const { adapter, calls } = fixture([json(data)]);

        await assert.rejects(
            adapter.attachSubmissionFile(input),
            code('ojs_submission_file_operations_unavailable')
        );

        assert.equal(calls.length, 1);
    });
}

await test('Invalid capability type rejected', async () => {
    const data = structuredClone(capabilities);
    data.capabilities.submission_file_checksum = 'true';

    assert.throws(
        () => validateOjsCapabilities(data),
        code('invalid_capability_value')
    );
});

console.log('\n=== MULTIPART DELIVERY ===');

await test('Creation independently verified', async () => {
    const { adapter, calls, queue } = fixture([
        json(capabilities),
        json(created, 201),
        json(recovered)
    ]);

    const result = await adapter.attachSubmissionFile(input);

    assert.equal(result.created, true);
    assert.equal(result.recovered, false);
    assert.equal(result.verified, true);
    assert.equal(result.remoteSubmissionFileId, '150');
    assert.equal(result.remoteStorageFileId, '112');
    assert.ok(Object.isFrozen(result));
    assert.equal(calls.length, 3);
    assert.equal(queue.length, 0);
});

await test('Exact authenticated multipart request', async () => {
    const { adapter, calls } = fixture([
        json(capabilities),
        json(created, 201),
        json(recovered)
    ]);

    await adapter.attachSubmissionFile(input);

    const upload = calls[1];

    assert.equal(upload.options.method, 'POST');
    assert.equal(upload.options.redirect, 'manual');
    assert.equal(upload.options.credentials, 'omit');

    assert.equal(
        upload.options.headers.Authorization,
        'Bearer private-test-token'
    );

    assert.equal(
        upload.options.headers['Content-Type'],
        undefined
    );

    assert.ok(upload.options.body instanceof FormData);

    assert.equal(
        upload.options.body.get('ar_identifier'),
        input.integrationIdentifier
    );

    assert.equal(
        upload.options.body.get('sha256'),
        sha256
    );

    const file = upload.options.body.get('file');

    assert.equal(file.type, 'application/pdf');
    assert.equal(file.name, 'AR-publication-package.pdf');

    assert.deepEqual(
        Buffer.from(await file.arrayBuffer()),
        pdf
    );

    assert.equal(calls[2].options.method, 'GET');

    assert.equal(
        calls[2].url.searchParams.get('ar_identifier'),
        input.integrationIdentifier
    );

    assert.ok(
        calls[2].url.pathname.endsWith(
            '/49/publications/49/ar-submission-file/checksum'
        )
    );
});

await test('Exact retry and explicit genre', async () => {
    const { adapter, calls } = fixture([
        json(capabilities),
        json(recovered),
        json(recovered)
    ]);

    const result = await adapter.attachSubmissionFile({
        ...input,
        genreId: 1
    });

    assert.equal(result.created, false);
    assert.equal(result.recovered, true);
    assert.equal(result.verified, true);

    assert.equal(
        calls[1].options.body.get('genre_id'),
        '1'
    );
});

await test('Standalone independent checksum', async () => {
    const { adapter, calls } = fixture([json(recovered)]);

    const result =
        await adapter.readSubmissionFileChecksum(input);

    assert.equal(result.verified, true);
    assert.equal(result.sha256, sha256);
    assert.equal(result.bytes, pdf.length);
    assert.equal(calls.length, 1);
});

console.log('\n=== LOCAL INPUT VALIDATION ===');

const invalidInputs = [
    [
        { integrationIdentifier: '../invalid' },
        'ojs_invalid_submission_file_identifier'
    ],
    [
        { integrationIdentifier: '' },
        'ojs_invalid_submission_file_identifier'
    ],
    [
        { remoteSubmissionId: 49 },
        'ojs_invalid_metadata_identity'
    ],
    [
        { remotePublicationId: '0' },
        'ojs_invalid_metadata_identity'
    ],
    [
        { remoteSubmissionId: '049' },
        'ojs_invalid_metadata_identity'
    ],
    [
        { remotePublicationId: '9007199254740992' },
        'ojs_invalid_metadata_identity'
    ],
    [
        { sha256: 'invalid' },
        'ojs_invalid_package_evidence'
    ],
    [
        { sha256: sha256.toUpperCase() },
        'ojs_invalid_package_evidence'
    ],
    [
        { bytes: 0 },
        'ojs_invalid_package_evidence'
    ],
    [
        { bytes: 1.5 },
        'ojs_invalid_package_evidence'
    ],
    [
        { bytes: pdf.length + 1 },
        'ojs_local_package_size_mismatch'
    ],
    [
        { pdf: 'not binary data' },
        'ojs_local_package_size_mismatch'
    ],
    [
        { pdf: undefined },
        'ojs_local_package_size_mismatch'
    ],
    [
        { genreId: 0 },
        'ojs_invalid_submission_file_genre'
    ],
    [
        { genreId: '1' },
        'ojs_invalid_submission_file_genre'
    ],
    [
        { sha256: '0'.repeat(64) },
        'ojs_local_package_checksum_mismatch'
    ],
    [
        { pdf: Buffer.alloc(pdf.length) },
        'ojs_invalid_local_pdf'
    ]
];

for (const [changes, expected] of invalidInputs) {
    await test(
        'Local rejection: ' + expected +
        ' / ' + Object.keys(changes).join(','),
        async () => {
            const { adapter, calls } = fixture();

            await assert.rejects(
                adapter.attachSubmissionFile({
                    ...input,
                    ...changes
                }),
                code(expected)
            );

            assert.equal(calls.length, 0);
        }
    );
}

console.log('\n=== REMOTE EVIDENCE VALIDATION ===');

const invalidResponses = [
    { ar_identifier: 'another-identity' },
    { submission_id: 50 },
    { publication_id: 50 },
    { submission_file_id: 0 },
    { submission_file_id: '150' },
    { submission_file_id: 9007199254740992 },
    { file_id: -1 },
    { file_id: 1.5 },
    { sha256: 'bad-hash' },
    { sha256: '0'.repeat(64) },
    { bytes: '100' },
    { bytes: 0 },
    { bytes: pdf.length + 1 },
    { created: 'true' },
    { created: false }
];

for (const changes of invalidResponses) {
    await test(
        'Invalid upload evidence: ' +
        JSON.stringify(changes),
        async () => {
            const { adapter, calls } = fixture([
                json(capabilities),
                json({ ...created, ...changes }, 201)
            ]);

            await assert.rejects(
                adapter.attachSubmissionFile(input),
                code(
                    'ojs_invalid_submission_file_evidence',
                    true
                )
            );

            assert.equal(calls.length, 2);
        }
    );
}

for (const changes of [
    { submission_file_id: 151 },
    { file_id: 113 }
]) {
    await test('Changed readback identity rejected', async () => {
        const { adapter } = fixture([
            json(capabilities),
            json(created, 201),
            json({ ...recovered, ...changes })
        ]);

        await assert.rejects(
            adapter.attachSubmissionFile(input),
            code(
                'ojs_submission_file_identity_mismatch',
                true
            )
        );
    });
}

for (const [name, response] of [
    ['missing attachment', json({}, 404)],
    ['storage unavailable', json({}, 503)],
    ['wrong checksum', json({
        ...recovered,
        sha256: '0'.repeat(64)
    })],
    ['wrong publication', json({
        ...recovered,
        publication_id: 50
    })],
    ['unexpected creation', json(created, 201)]
]) {
    await test('Readback failure: ' + name, async () => {
        const { adapter } = fixture([
            json(capabilities),
            json(created, 201),
            response
        ]);

        await assert.rejects(
            adapter.attachSubmissionFile(input),
            code(
                'ojs_submission_file_verification_failed',
                true
            )
        );
    });
}

await test('Standalone readback mismatch is nonmutating', async () => {
    const { adapter } = fixture([
        json({ ...recovered, file_id: 0 })
    ]);

    await assert.rejects(
        adapter.readSubmissionFileChecksum(input),
        code('ojs_invalid_submission_file_evidence')
    );
});

console.log('\n=== COMMUNICATION FAILURE RECOVERY ===');

for (const status of [401, 403, 409, 422, 503]) {
    await test('HTTP failure: ' + status, async () => {
        const { adapter, calls } = fixture([
            json(capabilities),
            json({}, status)
        ]);

        await assert.rejects(
            adapter.attachSubmissionFile(input),
            error =>
                error.code === 'journal_http_failure' &&
                error.status === status &&
                error.outcomeUnknown === true
        );

        assert.equal(calls.length, 2);
    });
}

await test('Redirect rejected without retry', async () => {
    const { adapter, calls } = fixture([
        json(capabilities),
        new Response(null, {
            status: 307,
            headers: {
                Location: 'https://other.example/upload'
            }
        })
    ]);

    await assert.rejects(
        adapter.attachSubmissionFile(input),
        code('journal_redirect_rejected', true)
    );

    assert.equal(calls.length, 2);
});

await test('Network failure preserves uncertainty', async () => {
    const { adapter, calls } = fixture([
        json(capabilities),
        () => {
            throw new Error('Simulated network failure');
        }
    ]);

    await assert.rejects(
        adapter.attachSubmissionFile(input),
        code('journal_transport_failure', true)
    );

    assert.equal(calls.length, 2);
});

await test('Upload timeout preserves uncertainty', async () => {
    const { adapter, calls } = fixture([
        json(capabilities),
        (url, options) => new Promise((resolve, reject) => {
            const keepAlive = setTimeout(() => {
                reject(new Error('Timeout signal missing'));
            }, 1000);

            options.signal.addEventListener('abort', () => {
                clearTimeout(keepAlive);
                reject(options.signal.reason);
            }, { once: true });
        })
    ], {
        timeoutMs: 100
    });

    await assert.rejects(
        adapter.attachSubmissionFile(input),
        code('journal_request_timeout', true)
    );

    assert.equal(calls.length, 2);
});

await test('Lost response recovered by subsequent execution', async () => {
    const { adapter, calls } = fixture([
        json(capabilities),
        () => {
            throw new Error('Response lost after commit');
        },
        json(capabilities),
        json(recovered),
        json(recovered)
    ]);

    await assert.rejects(
        adapter.attachSubmissionFile(input),
        code('journal_transport_failure', true)
    );

    const result = await adapter.attachSubmissionFile(input);

    assert.equal(result.recovered, true);
    assert.equal(result.verified, true);
    assert.equal(calls.length, 5);
});

await test('Package snapshot survives caller mutation', async () => {
    const mutable = Buffer.from(pdf);

    const { adapter } = fixture([
        () => {
            mutable.fill(0);
            return json(capabilities);
        },
        async (url, options) => {
            const file = options.body.get('file');

            assert.deepEqual(
                Buffer.from(await file.arrayBuffer()),
                pdf
            );

            return json(created, 201);
        },
        json(recovered)
    ]);

    const result = await adapter.attachSubmissionFile({
        ...input,
        pdf: mutable
    });

    assert.equal(result.verified, true);
});

console.log(
    '\nALL ' + passed +
    ' OJS SUBMISSION FILE ADAPTER TESTS PASSED'
);
