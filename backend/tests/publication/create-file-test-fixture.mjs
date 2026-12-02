import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { createOjsAdapter } from '../../lib/publication/adapters/ojs.js';

dotenv.config({
    path: '/root/alexandria-review/.env'
});

const identifier = process.argv[2];

assert.match(
    identifier || '',
    /^ar-file-concurrency-test-[A-Za-z0-9-]+$/
);

const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME
});

try {
    const [rows] = await db.execute(`
        SELECT ojs_base_url,
               ojs_api_token,
               ojs_section_default_id
        FROM journals
        WHERE id = ?
    `, [7]);

    assert.equal(rows.length, 1);

    const journal = rows[0];
    assert.ok(journal.ojs_base_url);
    assert.ok(journal.ojs_api_token);

    const sectionId = Number(
        journal.ojs_section_default_id
    );

    assert.ok(
        Number.isSafeInteger(sectionId) &&
        sectionId > 0
    );

    console.log('PASS: Registered journal configuration');

    const adapter = createOjsAdapter({
        baseUrl: journal.ojs_base_url,
        token: journal.ojs_api_token,
        timeoutMs: 30000
    });

    const params = {
        integrationIdentifier: identifier,
        sectionId,
        locale: 'en'
    };

    const first = await adapter.createSubmission(params);

    console.log('PASS: Native submission available');
    console.log(JSON.stringify(first));

    const second = await adapter.createSubmission(params);

    assert.equal(
        second.remoteSubmissionId,
        first.remoteSubmissionId
    );

    assert.equal(
        second.remotePublicationId,
        first.remotePublicationId
    );

    assert.equal(second.created, false);
    assert.equal(second.recovered, true);

    console.log('PASS: Native submission identity recovered');
    console.log('337C-5C-3H-7I PASSED');

} finally {
    await db.end();
}
