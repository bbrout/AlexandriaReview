import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';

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

const digest = data =>
    createHash('sha256').update(data).digest('hex');

const sha256 = digest(pdf);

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
        `SELECT ojs_base_url,
                ojs_api_token,
                ojs_section_default_id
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

let passed = 0;

function pass(name) {
    passed++;
    console.log('PASS: ' + name);
}

const capabilities = await adapter.discoverCapabilities();

assert.equal(capabilities.submissionFileOperationsReady, true);
assert.equal(capabilities.automatedPublicationReady, false);

pass('Required live capabilities available');

const integrationIdentifier =
    'ar-file-concurrency-test-adapter-' +
    randomBytes(8).toString('hex');

const submissionInput = {
    integrationIdentifier,
    sectionId: Number(journal.ojs_section_default_id),
    locale: 'en'
};

const submission = await adapter.createSubmission(
    submissionInput
);

assert.equal(submission.created, true);
assert.equal(submission.recovered, false);

const {
    remoteSubmissionId,
    remotePublicationId
} = submission;

assert.ok(Number(remoteSubmissionId) > 49);
assert.ok(Number(remotePublicationId) > 49);

pass('Fresh native submission created');

console.log('Fixture identifier:', integrationIdentifier);
console.log('Submission ID:', remoteSubmissionId);
console.log('Publication ID:', remotePublicationId);

const input = {
    integrationIdentifier,
    remoteSubmissionId,
    remotePublicationId,
    pdf,
    sha256,
    bytes: pdf.length
};

const recoveredSubmission =
    await adapter.createSubmission(submissionInput);

assert.equal(recoveredSubmission.created, false);
assert.equal(recoveredSubmission.recovered, true);

assert.equal(
    recoveredSubmission.remoteSubmissionId,
    remoteSubmissionId
);

assert.equal(
    recoveredSubmission.remotePublicationId,
    remotePublicationId
);

pass('Submission creation independently recoverable');

await assert.rejects(
    adapter.readSubmissionFileChecksum(input),
    error =>
        error.code === 'journal_http_failure' &&
        error.status === 404
);

pass('Fresh submission has no attachment');

await assert.rejects(
    adapter.attachSubmissionFile({
        ...input,
        genreId: 2147483647
    }),
    error =>
        error.code === 'journal_http_failure' &&
        error.status === 422
);

pass('Invalid native genre rejected');

await assert.rejects(
    adapter.readSubmissionFileChecksum(input),
    error =>
        error.code === 'journal_http_failure' &&
        error.status === 404
);

pass('Rejected creation left no attachment');

console.log('=== Concurrent initial adapter uploads ===');

const outcomes = await Promise.allSettled(
    Array.from(
        { length: 5 },
        () => adapter.attachSubmissionFile(input)
    )
);

for (const [index, outcome] of outcomes.entries()) {
    if (outcome.status === 'rejected') {
        console.error(
            'Upload failed:',
            index + 1,
            outcome.reason?.code,
            outcome.reason?.status
        );
    }
}

assert.ok(
    outcomes.every(
        outcome => outcome.status === 'fulfilled'
    ),
    'One or more concurrent uploads failed'
);

const results = outcomes.map(outcome => outcome.value);

pass('All five concurrent adapter uploads succeeded');

const creations = results.filter(
    result => result.created === true
);

const recoveries = results.filter(
    result => result.recovered === true
);

assert.equal(creations.length, 1);
pass('Exactly one initial attachment created');

assert.equal(recoveries.length, 4);
pass('Exactly four existing attachments recovered');

const reference = creations[0];

function verify(result) {
    for (const field of [
        'integrationIdentifier',
        'remoteSubmissionId',
        'remotePublicationId',
        'remoteSubmissionFileId',
        'remoteStorageFileId',
        'sha256',
        'bytes'
    ]) {
        assert.equal(result[field], reference[field]);
    }

    assert.equal(result.verified, true);
    assert.ok(Object.isFrozen(result));
}

for (const [index, result] of results.entries()) {
    verify(result);
    pass('Verified concurrent result ' + (index + 1));
}

assert.equal(reference.sha256, sha256);
assert.equal(reference.bytes, pdf.length);

pass('Committed package evidence matches local PDF');

for (let index = 1; index <= 5; index++) {
    const result =
        await adapter.readSubmissionFileChecksum(input);

    verify(result);
    assert.equal(result.created, false);
    assert.equal(result.recovered, true);

    pass('Independent checksum readback ' + index);
}

const conflictingPdf = Buffer.concat([
    pdf,
    Buffer.from('\n% Fresh adapter conflict test\n')
]);

await assert.rejects(
    adapter.attachSubmissionFile({
        ...input,
        pdf: conflictingPdf,
        bytes: conflictingPdf.length,
        sha256: digest(conflictingPdf)
    }),
    error =>
        error.code === 'journal_http_failure' &&
        error.status === 409 &&
        error.outcomeUnknown === true
);

pass('Conflicting package rejected');

const finalRecovery =
    await adapter.attachSubmissionFile(input);

verify(finalRecovery);

assert.equal(finalRecovery.created, false);
assert.equal(finalRecovery.recovered, true);

pass('Original attachment recovered after conflict');

const finalChecksum =
    await adapter.readSubmissionFileChecksum(input);

verify(finalChecksum);

pass('Final independent verification successful');

console.log('\n=== COMMITTED FIXTURE EVIDENCE ===');

console.log(JSON.stringify(reference, null, 2));

console.log('\nTotal checks passed:', passed);
console.log('337C-5D-4 PASSED');
