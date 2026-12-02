import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { createOjsAdapter } from '../../lib/publication/adapters/ojs.js';

dotenv.config({
    path: '/root/alexandria-review/.env'
});

const identifier =
    'ar-file-concurrency-test-http-' +
    randomBytes(8).toString('hex');

const pdf = await readFile(
    '/tmp/ar-test-337C-5C/package.pdf'
);

const hash = createHash('sha256')
    .update(pdf).digest('hex');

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
        SELECT ojs_base_url,
               ojs_api_token,
               ojs_section_default_id
        FROM journals WHERE id = ?
    `, [7]);

    assert.equal(rows.length, 1);
    journal = rows[0];
} finally {
    await db.end();
}

const base = journal.ojs_base_url.replace(/\/+$/, '');

assert.equal(new URL(base).protocol, 'https:');
assert.ok(journal.ojs_api_token);

const adapter = createOjsAdapter({
    baseUrl: base,
    token: journal.ojs_api_token,
    timeoutMs: 30000
});

let passed = 0;

function pass(name) {
    passed++;
    console.log('PASS: ' + name);
}

const submission = await adapter.createSubmission({
    integrationIdentifier: identifier,
    sectionId: Number(journal.ojs_section_default_id),
    locale: 'en'
});

assert.equal(submission.created, true);

const sid = Number(submission.remoteSubmissionId);
const pid = Number(submission.remotePublicationId);

assert.ok(Number.isSafeInteger(sid) && sid > 48);
assert.ok(Number.isSafeInteger(pid) && pid > 48);

pass('Fresh disposable submission created');

console.log('Fixture identifier: ' + identifier);
console.log('Submission ID: ' + sid);
console.log('Publication ID: ' + pid);

const root =
    `api/v1/submissions/${sid}/publications/${pid}` +
    '/ar-submission-file';

const checksum = root + '/checksum?ar_identifier=' +
    encodeURIComponent(identifier);

async function request(path, method = 'GET', body) {
    const response = await fetch(base + '/' + path, {
        method,
        body,
        headers: {
            Accept: 'application/json',
            Authorization: 'Bearer ' + journal.ojs_api_token
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(60000)
    });

    const data = await response.json();

    return {
        status: response.status,
        data,
        cache: response.headers.get('cache-control')
    };
}

function form() {
    const f = new FormData();

    f.append('ar_identifier', identifier);
    f.append('sha256', hash);

    f.append('file',
        new Blob([pdf], {type: 'application/pdf'}),
        'package.pdf'
    );

    return f;
}

function verifyEvidence(r) {
    assert.ok([200, 201].includes(r.status),
        `HTTP ${r.status}: ${r.data?.error || 'unknown'}`);

    const d = r.data;

    assert.equal(d.ar_identifier, identifier);
    assert.equal(d.submission_id, sid);
    assert.equal(d.publication_id, pid);
    assert.equal(d.sha256, hash);
    assert.equal(d.bytes, pdf.length);

    assert.ok(Number.isSafeInteger(d.file_id));
    assert.ok(d.file_id > 0);

    assert.ok(Number.isSafeInteger(d.submission_file_id));
    assert.ok(d.submission_file_id > 0);

    assert.equal(typeof d.created, 'boolean');
    assert.equal(r.status, d.created ? 201 : 200);
    assert.match(r.cache || '', /no-store/);

    return d;
}

const before = await request(checksum);

assert.equal(before.status, 404);
assert.equal(before.data.error,
    'ar_submission_file_not_attached');

pass('Fresh identity has no attachment');

const responses = await Promise.all(
    Array.from({length: 5}, () =>
        request(root, 'POST', form())
    )
);

console.log('Concurrent HTTP statuses:',
    responses.map(r => r.status).join(', '));

for (const r of responses) {
    verifyEvidence(r);
}

pass('All five concurrent uploads succeeded');

assert.equal(
    responses.filter(r => r.status === 201).length,
    1
);

pass('Exactly one HTTP creation');

assert.equal(
    responses.filter(r => r.status === 200).length,
    4
);

pass('Exactly four HTTP recoveries');

const created = responses.find(
    r => r.status === 201
).data;

for (const r of responses) {
    assert.equal(r.data.file_id, created.file_id);
    assert.equal(
        r.data.submission_file_id,
        created.submission_file_id
    );
}

pass('All uploads returned identical file identities');

for (let i = 1; i <= 5; i++) {
    const r = await request(checksum);
    const d = verifyEvidence(r);

    assert.equal(d.created, false);
    assert.equal(d.file_id, created.file_id);
    assert.equal(
        d.submission_file_id,
        created.submission_file_id
    );

    pass('Independent HTTP checksum recovery ' + i);
}

const retry = await request(root, 'POST', form());
const recovered = verifyEvidence(retry);

assert.equal(recovered.created, false);
assert.equal(recovered.file_id, created.file_id);
assert.equal(
    recovered.submission_file_id,
    created.submission_file_id
);

pass('Subsequent upload recovered original attachment');

console.log('\n=== COMMITTED FIXTURE EVIDENCE ===');
console.log(JSON.stringify(created, null, 2));

console.log('\nTotal checks passed: ' + passed);
console.log('337C-5C-4B PASSED');
