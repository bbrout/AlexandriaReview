import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

dotenv.config({
    path: '/root/alexandria-review/.env',
    quiet: true
});

const pdf = await readFile(
    '/tmp/ar-test-337C-5C/package.pdf'
);

const sha256 = createHash('sha256')
    .update(pdf).digest('hex');

assert.equal(pdf.length, 601);

assert.equal(
    sha256,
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
    const [rows] = await db.execute(
        `SELECT ojs_base_url, ojs_api_token
         FROM journals WHERE id = ?`,
        [7]
    );

    assert.equal(rows.length, 1);
    journal = rows[0];
} finally {
    await db.end();
}

const adapter = createOjsAdapter({
    baseUrl: journal.ojs_base_url,
    token: journal.ojs_api_token,
    timeoutMs: 60000
});

const input = {
    integrationIdentifier:
        'ar-file-concurrency-test-http-36f95daa965932aa',
    remoteSubmissionId: '49',
    remotePublicationId: '49',
    pdf,
    sha256,
    bytes: pdf.length
};

let passed = 0;

function pass(name) {
    passed++;
    console.log('PASS: ' + name);
}

function verify(result) {
    assert.equal(result.integrationIdentifier,
        input.integrationIdentifier);

    assert.equal(result.remoteSubmissionId, '49');
    assert.equal(result.remotePublicationId, '49');
    assert.equal(result.remoteSubmissionFileId, '150');
    assert.equal(result.remoteStorageFileId, '112');
    assert.equal(result.sha256, sha256);
    assert.equal(result.bytes, 601);
    assert.equal(result.created, false);
    assert.equal(result.recovered, true);
    assert.equal(result.verified, true);
}

const capabilities = await adapter.discoverCapabilities();

assert.equal(capabilities.submissionFileOperationsReady, true);
assert.equal(capabilities.automatedPublicationReady, false);

pass('Live capability discovery');

verify(await adapter.readSubmissionFileChecksum(input));
pass('Independent initial checksum');

verify(await adapter.attachSubmissionFile(input));
pass('Authenticated multipart recovery');

const results = await Promise.all(
    Array.from(
        { length: 5 },
        () => adapter.attachSubmissionFile(input)
    )
);

for (const [index, result] of results.entries()) {
    verify(result);
    pass('Concurrent verified recovery ' + (index + 1));
}

const conflictingPdf = Buffer.concat([
    pdf,
    Buffer.from('\n% Adapter conflict test\n')
]);

await assert.rejects(
    adapter.attachSubmissionFile({
        ...input,
        pdf: conflictingPdf,
        bytes: conflictingPdf.length,
        sha256: createHash('sha256')
            .update(conflictingPdf).digest('hex')
    }),
    error =>
        error.code === 'journal_http_failure' &&
        error.status === 409 &&
        error.outcomeUnknown === true
);

pass('Conflicting package rejected');

verify(await adapter.readSubmissionFileChecksum(input));
pass('Original package preserved after conflict');

console.log('\nLive adapter checks passed: ' + passed);
console.log('LIVE SUBMISSION FILE ADAPTER PASSED');
