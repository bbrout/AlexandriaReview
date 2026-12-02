import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

dotenv.config({
    path: '/root/alexandria-review/.env'
});

const identifier = 'ar-file-concurrency-test-337C-5C';
const sid = 48;
const pid = 48;
const expectedFileId = 111;
const expectedSubmissionFileId = 149;

const pdf = await readFile(
    '/tmp/ar-test-337C-5C/package.pdf'
);

const sha256 = data =>
    createHash('sha256').update(data).digest('hex');

const hash = sha256(pdf);

assert.equal(pdf.length, 601);
assert.equal(hash,
    'd34533e068ec8a49204edcd906d630893b0116685bc64908045731b83e5def80'
);

const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME
});

let journal;

try {
    const [rows] = await db.execute(`
        SELECT ojs_base_url, ojs_api_token
        FROM journals WHERE id = ?
    `, [7]);

    assert.equal(rows.length, 1);
    journal = rows[0];
} finally {
    await db.end();
}

assert.ok(journal.ojs_api_token);

const base = journal.ojs_base_url.replace(/\/+$/, '');
assert.equal(new URL(base).protocol, 'https:');

const root =
    `api/v1/submissions/${sid}/publications/${pid}` +
    '/ar-submission-file';

const checksum = root + '/checksum';
const query = '?ar_identifier=' +
    encodeURIComponent(identifier);

let passed = 0;
let failed = 0;

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log('PASS: ' + name);
    } catch (e) {
        failed++;
        console.log('FAIL: ' + name);
        console.log(String(e.message).slice(0, 600));
    }
}

async function request(path, options = {}) {
    const headers = {
        Accept: 'application/json',
        ...options.headers
    };

    if (options.auth !== false) {
        headers.Authorization =
            'Bearer ' + journal.ojs_api_token;
    }

    const response = await fetch(base + '/' + path, {
        method: options.method || 'GET',
        headers,
        body: options.body,
        redirect: 'manual',
        signal: AbortSignal.timeout(30000)
    });

    const text = await response.text();

    let data;
    try {
        data = JSON.parse(text);
    } catch {
        data = null;
    }

    return {
        status: response.status,
        data,
        cache: response.headers.get('cache-control')
    };
}

function status(response, expected) {
    assert.equal(
        response.status,
        expected,
        `Expected HTTP ${expected}; received ` +
        `${response.status}; error: ` +
        `${response.data?.error || 'no JSON error'}`
    );
}

function evidence(response) {
    status(response, 200);

    const d = response.data;

    assert.ok(d);
    assert.equal(d.ar_identifier, identifier);
    assert.equal(d.submission_id, sid);
    assert.equal(d.publication_id, pid);
    assert.equal(d.file_id, expectedFileId);
    assert.equal(
        d.submission_file_id,
        expectedSubmissionFileId
    );
    assert.equal(d.sha256, hash);
    assert.equal(d.bytes, pdf.length);
    assert.equal(d.created, false);
    assert.match(response.cache || '', /no-store/);
}

function form({
    data = pdf,
    digest = hash,
    id = identifier,
    genre,
    extra = false,
    omitFile = false
} = {}) {
    const f = new FormData();

    f.append('ar_identifier', id);
    f.append('sha256', digest);

    if (!omitFile) {
        f.append(
            'file',
            new Blob([data], {
                type: 'application/pdf'
            }),
            'package.pdf'
        );
    }

    if (genre !== undefined) {
        f.append('genre_id', String(genre));
    }

    if (extra) {
        f.append('unexpected_field', 'test');
    }

    return f;
}

const post = (body, path = root, auth = true) =>
    request(path, {
        method: 'POST',
        body,
        auth
    });

await test('Capabilities advertise all three operations',
    async () => {
        const r = await request(
            'api/v1/submissions/ar-capabilities'
        );

        status(r, 200);

        for (const key of [
            'submission_file_attachment',
            'submission_file_checksum',
            'idempotent_submission_file_attachment'
        ]) {
            assert.equal(r.data.capabilities[key], true);
        }
    }
);

await test('Authenticated checksum recovery', async () => {
    evidence(await request(checksum + query));
});

await test('Unauthenticated checksum denied', async () => {
    const r = await request(checksum + query, {
        auth: false
    });

    assert.ok([401, 403].includes(r.status),
        `Unexpected HTTP ${r.status}`);
});

await test('Unauthenticated upload denied', async () => {
    const r = await post(form(), root, false);

    assert.ok([401, 403].includes(r.status),
        `Unexpected HTTP ${r.status}`);
});

await test('Missing checksum identifier rejected', async () => {
    status(await request(checksum), 422);
});

await test('Malformed identifier rejected', async () => {
    status(await request(
        checksum + '?ar_identifier=%20'
    ), 422);
});

await test('Additional query parameter rejected', async () => {
    status(await request(
        checksum + query + '&unexpected=1'
    ), 422);
});

await test('Unknown identity rejected', async () => {
    status(await request(
        checksum + '?ar_identifier=ar-unknown-test'
    ), 404);
});

await test('Mismatched publication rejected', async () => {
    const wrong = root.replace(
        '/publications/48/',
        '/publications/47/'
    );

    status(await request(
        wrong + '/checksum' + query
    ), 404);
});

await test('Missing PDF rejected', async () => {
    status(await post(form({ omitFile: true })), 422);
});

await test('Incorrect upload checksum rejected', async () => {
    status(await post(form({
        digest: '0'.repeat(64)
    })), 422);
});

await test('Non-PDF content rejected', async () => {
    const data = Buffer.from('Not a PDF');

    status(await post(form({
        data,
        digest: sha256(data)
    })), 422);
});

await test('Unexpected multipart field rejected', async () => {
    status(await post(form({ extra: true })), 422);
});

await test('Upload query parameter rejected', async () => {
    status(await post(
        form(), root + '?unexpected=1'
    ), 422);
});

await test('JSON upload rejected', async () => {
    status(await request(root, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            ar_identifier: identifier,
            sha256: hash
        })
    }), 422);
});

await test('Exact multipart retry recovers attachment',
    async () => {
        evidence(await post(form()));
    }
);

await test('Five concurrent HTTP retries recover same file',
    async () => {
        const responses = await Promise.all(
            Array.from({ length: 5 }, () =>
                post(form())
            )
        );

        for (const r of responses) {
            evidence(r);
        }
    }
);

await test('Conflicting package rejected', async () => {
    const data = Buffer.concat([
        pdf,
        Buffer.from('\n% AR conflict test\n')
    ]);

    const r = await post(form({
        data,
        digest: sha256(data)
    }));

    status(r, 409);
    assert.equal(
        r.data.error,
        'ar_submission_file_package_conflict'
    );
});

await test('Unknown upload identity rejected', async () => {
    status(await post(form({
        id: 'ar-unknown-test'
    })), 404);
});

await test('Original package remains intact', async () => {
    evidence(await request(checksum + query));
});

console.log('\n=== HTTP TEST SUMMARY ===');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed) {
    process.exitCode = 1;
} else {
    console.log('337C-5C-4A-4 PASSED');
}
