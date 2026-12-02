import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

let passed = 0;

function check(condition, description) {
    assert.ok(condition, description);
    passed++;
    console.log('PASS:', description);
}

async function reject(fn, pattern, description) {
    await assert.rejects(fn, pattern);
    check(true, description);
}

function fixture() {
    const pdf = Buffer.from('%PDF-1.4\nSynthetic fixture\n');

    const input = {
        integrationIdentifier: 'ar-galley-test',
        remoteSubmissionId: '101',
        remotePublicationId: '201',
        remoteGalleyId: '301',
        sha256: createHash('sha256').update(pdf).digest('hex'),
        bytes: pdf.length,
        pdf,
        genreId: 1
    };

    const state = {
        requests: [],
        created: false,
        attached: false,
        unavailable: false,
        creationPatch: {},
        attachmentPatch: {},
        checksumPatch: {},
        checksumFailure: false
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
            idempotent_galley_attachment: true
        }
    };

    function json(data, status = 200) {
        return new Response(
            JSON.stringify(data),
            {
                status,
                headers: {
                    'Content-Type': 'application/json'
                }
            }
        );
    }

    function evidence() {
        return {
            publication_id: 201,
            galley_id: 301,
            ar_identifier: input.integrationIdentifier,
            submission_file_id: 401,
            file_id: 501,
            bytes: input.bytes,
            sha256: input.sha256
        };
    }

    const adapter = createOjsAdapter({
        baseUrl: 'https://journal.example/index.php/test',
        token: 'synthetic-test-token',

        async fetchImpl(url, options) {
            const pathname = new URL(url).pathname;

            state.requests.push({
                pathname,
                method: options.method,
                body: options.body
            });

            if (pathname.endsWith('/ar-capabilities')) {
                const result = structuredClone(capabilities);

                if (state.unavailable) {
                    result.capabilities.galley_attachment = false;
                }

                return json(result);
            }

            if (pathname.endsWith('/ar-galleys')) {
                assert.equal(options.method, 'POST');

                const body = JSON.parse(options.body);

                assert.equal(
                    body.ar_identifier,
                    input.integrationIdentifier
                );

                assert.equal(body.label, 'PDF');

                const created = !state.created;
                state.created = true;

                return json({
                    publication_id: 201,
                    galley_id: 301,
                    ar_identifier: input.integrationIdentifier,
                    created,
                    ...state.creationPatch
                }, created ? 201 : 200);
            }

            if (pathname.endsWith('/301/attachment')) {
                assert.equal(options.method, 'POST');

                const form = options.body;

                assert.ok(form instanceof FormData);

                assert.equal(
                    form.get('ar_identifier'),
                    input.integrationIdentifier
                );

                assert.equal(form.get('sha256'), input.sha256);
                assert.equal(form.get('genre_id'), '1');

                assert.deepEqual(
                    Buffer.from(
                        await form.get('file').arrayBuffer()
                    ),
                    pdf
                );

                const created = !state.attached;
                state.attached = true;

                return json({
                    ...evidence(),
                    created,
                    ...state.attachmentPatch
                }, created ? 201 : 200);
            }

            if (pathname.endsWith('/301/checksum')) {
                assert.equal(options.method, 'GET');

                if (state.checksumFailure) {
                    return json({ error: 'unavailable' }, 500);
                }

                return json({
                    ...evidence(),
                    ...state.checksumPatch
                });
            }

            throw new Error('Unexpected endpoint');
        }
    });

    return { adapter, input, state };
}

const f = fixture();

const created = await f.adapter.createGalley(f.input);

check(created.created, 'Galley created');
check(created.remoteGalleyId === '301', 'Galley identity verified');
check(Object.isFrozen(created), 'Creation evidence immutable');

const recovered = await f.adapter.createGalley(f.input);

check(
    recovered.recovered && !recovered.created,
    'Existing galley recovered'
);

const attached = await f.adapter.attachGalleyPdf(f.input);

check(attached.verified, 'Attachment independently verified');
check(attached.created, 'New attachment acknowledged');
check(attached.remoteGalleyFileId === '401', 'Galley file ID verified');
check(attached.remoteStorageFileId === '501', 'Storage file ID verified');
check(attached.sha256 === f.input.sha256, 'Exact checksum preserved');
check(attached.bytes === f.input.bytes, 'Exact byte count preserved');
check(Object.isFrozen(attached), 'Attachment evidence immutable');

check(
    f.state.requests.at(-1).pathname.endsWith('/checksum'),
    'Independent checksum request follows attachment'
);

const repeated = await f.adapter.attachGalleyPdf(f.input);

check(
    repeated.verified && repeated.recovered,
    'Identical attachment recovered'
);

const read = await f.adapter.readGalleyChecksum(f.input);

check(read.verified, 'Standalone checksum verification');

for (const [field, value] of [
    ['ar_identifier', 'wrong'],
    ['publication_id', 999],
    ['galley_id', 0],
    ['created', false]
]) {
    const x = fixture();
    x.state.creationPatch[field] = value;

    await reject(
        () => x.adapter.createGalley(x.input),
        /ojs_invalid_galley_creation_evidence/,
        'Invalid creation evidence rejected: ' + field
    );
}

for (const [field, value] of [
    ['ar_identifier', 'wrong'],
    ['publication_id', 999],
    ['galley_id', 999],
    ['submission_file_id', 0],
    ['file_id', 0],
    ['sha256', 'b'.repeat(64)],
    ['bytes', 999]
]) {
    const x = fixture();
    x.state.checksumPatch[field] = value;

    await reject(
        () => x.adapter.readGalleyChecksum(x.input),
        /ojs_invalid_galley_file_evidence/,
        'Invalid checksum evidence rejected: ' + field
    );
}

for (const [field, value] of [
    ['submission_file_id', 402],
    ['file_id', 502]
]) {
    const x = fixture();
    x.state.checksumPatch[field] = value;

    await reject(
        () => x.adapter.attachGalleyPdf(x.input),
        /ojs_galley_file_identity_mismatch/,
        'Attachment readback conflict rejected: ' + field
    );
}

for (const [field, value, pattern] of [
    [
        'sha256',
        'b'.repeat(64),
        /ojs_galley_local_checksum_mismatch/
    ],
    [
        'bytes',
        1,
        /ojs_galley_local_size_mismatch/
    ],
    [
        'bytes',
        33554433,
        /ojs_galley_package_too_large/
    ],
    [
        'remoteGalleyId',
        '../301',
        /ojs_invalid_galley_identity/
    ],
    [
        'integrationIdentifier',
        'wrong identifier',
        /ojs_invalid_galley_identifier/
    ],
    [
        'genreId',
        0,
        /ojs_invalid_galley_genre/
    ]
]) {
    const x = fixture();

    await reject(
        () => x.adapter.attachGalleyPdf({
            ...x.input,
            [field]: value
        }),
        pattern,
        'Invalid local input rejected: ' + field
    );

    check(
        x.state.requests.length === 0,
        'Invalid input performs no remote request'
    );
}

const unavailable = fixture();

unavailable.state.unavailable = true;

await reject(
    () => unavailable.adapter.createGalley(unavailable.input),
    /ojs_galley_operations_unavailable/,
    'Missing journal capability prevents creation'
);

check(
    unavailable.state.requests.length === 1,
    'Unavailable capability prevents remote mutation'
);

const failure = fixture();

failure.state.checksumFailure = true;

await assert.rejects(
    () => failure.adapter.attachGalleyPdf(failure.input),
    error =>
        error.code === 'ojs_galley_verification_failed' &&
        error.outcomeUnknown === true
);

check(true, 'Failed readback preserves uncertain outcome');

const malformed = fixture();

malformed.state.attachmentPatch.sha256 = 'c'.repeat(64);

await assert.rejects(
    () => malformed.adapter.attachGalleyPdf(malformed.input),
    error =>
        error.code === 'ojs_invalid_galley_file_evidence' &&
        error.outcomeUnknown === true
);

check(true, 'Invalid attachment acknowledgement fails closed');

console.log(
    'ALL ' + passed + ' OJS GALLEY ADAPTER TESTS PASSED'
);
