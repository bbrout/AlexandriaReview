import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

dotenv.config({
    path: '/root/alexandria-review/.env'
});

const integrationIdentifier =
    'ar-file-concurrency-test-crash-efcee5f2bbcae7c5';

const remoteSubmissionId = '51';
const remotePublicationId = '51';

const work = '/tmp/ar-native-crash.TsWoe9';

const packageBytes = await fs.readFile(
    '/tmp/ar-test-337C-5C/package.pdf'
);

const sha256 = crypto.createHash('sha256')
    .update(packageBytes)
    .digest('hex');

const crash = JSON.parse(
    await fs.readFile(
        `${work}/writer-ready.json`,
        'utf8'
    )
);

const orphanPath = '/var/ojs_files/' +
    crash.storage_path;

let passed = 0;

function check(condition, name) {
    assert.ok(condition, name);
    passed++;
    console.log(`PASS: ${name}`);
}

async function verifyOrphan() {
    const bytes = await fs.readFile(orphanPath);

    return bytes.length === packageBytes.length &&
        crypto.createHash('sha256')
            .update(bytes)
            .digest('hex') === sha256;
}

check(
    crash.storage_path ===
    'journals/1/articles/51/ar-submission-07b9a1ba71f70a0c525c889a367869f3.pdf',
    'Correct crash-generated orphan selected'
);

check(
    packageBytes.length === 601,
    'Correct disposable package size'
);

check(
    await verifyOrphan(),
    'Crash-generated orphan remains intact'
);

const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME
});

try {
    const [rows] = await db.execute(
        `SELECT ojs_base_url,
                ojs_api_token,
                ojs_section_default_id
         FROM journals
         WHERE id = ?`,
        [7]
    );

    assert.equal(rows.length, 1);

    const journal = rows[0];

    const adapter = createOjsAdapter({
        baseUrl: journal.ojs_base_url,
        token: journal.ojs_api_token,
        timeoutMs: 30000
    });

    const identity = {
        integrationIdentifier,
        remoteSubmissionId,
        remotePublicationId
    };

    const evidence = {
        ...identity,
        sha256,
        bytes: packageBytes.length
    };

    console.log('\n=== Concurrent recovery uploads ===');

    const results = await Promise.all(
        Array.from({ length: 5 }, () =>
            adapter.attachSubmissionFile({
                ...identity,
                pdf: packageBytes,
                bytes: packageBytes.length,
                sha256,
                genreId: 1
            })
        )
    );

    check(
        results.length === 5,
        'All five recovery uploads completed'
    );

    check(
        results.filter(r => r.created === true)
            .length === 1,
        'Exactly one new attachment created'
    );

    check(
        results.filter(r => r.recovered === true)
            .length === 4,
        'Four concurrent requests recovered attachment'
    );

    const first = results[0];

    for (const [index, result] of results.entries()) {
        check(
            result.verified === true &&
            result.integrationIdentifier ===
                integrationIdentifier &&
            result.remoteSubmissionId ===
                remoteSubmissionId &&
            result.remotePublicationId ===
                remotePublicationId &&
            result.remoteSubmissionFileId ===
                first.remoteSubmissionFileId &&
            result.remoteStorageFileId ===
                first.remoteStorageFileId &&
            result.sha256 === sha256 &&
            result.bytes === packageBytes.length,
            `Recovery upload ${index + 1}: identical verified evidence`
        );
    }

    check(
        first.remoteSubmissionFileId !==
            String(crash.native_file.submission_file_id),
        'Rolled-back native file identity not reused'
    );

    check(
        first.remoteStorageFileId !==
            String(crash.native_file.file_id),
        'Rolled-back storage identity not reused'
    );

    console.log('\n=== Independent checksum recovery ===');

    for (let i = 1; i <= 5; i++) {
        const result =
            await adapter.readSubmissionFileChecksum(
                evidence
            );

        check(
            result.verified === true &&
            result.remoteSubmissionFileId ===
                first.remoteSubmissionFileId &&
            result.remoteStorageFileId ===
                first.remoteStorageFileId &&
            result.sha256 === sha256 &&
            result.bytes === packageBytes.length,
            `Independent checksum recovery ${i}`
        );
    }

    check(
        await verifyOrphan(),
        'Original crash-generated orphan remains intact'
    );

    await fs.writeFile(
        `${work}/recovered-attachment.json`,
        JSON.stringify(first, null, 2),
        { flag: 'wx', mode: 0o600 }
    );

    console.log('\n=== Durable recovery evidence ===');
    console.log(JSON.stringify(first, null, 2));

    console.log(
        `\nLive recovery checks passed: ${passed}`
    );

} finally {
    await db.end();
}
