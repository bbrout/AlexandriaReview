import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

import {
    createPublicationRepository
} from '../../lib/publication/repository.js';

import {
    createSecurityRepository
} from '../../lib/publication/security-repository.js';

import {
    createPublicationSecurityGateway
} from '../../lib/publication/security-gateway.js';

import {
    createPublicationExecutor
} from '../../lib/publication/execute-publication.js';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

import {
    preparePublicationMetadata,
    prepareAuthorMetadata
} from '../../lib/publication/metadata.js';

dotenv.config({
    path: '/root/alexandria-review/.env',
    quiet: true
});

const db = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    connectionLimit: 2,
    supportBigNumbers: true,
    bigNumberStrings: true
});

const uploadRoot =
    '/var/lib/alexandria-review/uploads';

const source =
    uploadRoot +
    '/authors/14/submissions/10/final-package.pdf';

const expectedHash =
    'fe30764649eadf03b6eaca73c7f278b627558e04c9020bd4f8bd7f02a0caa25c';

try {
    const [rows] = await db.execute(`
        SELECT
            arc.id AS contract_id,
            arc.author_id,
            arc.submission_id,
            arc.reviewer_id,
            arc.selected_journal_id,
            arc.contract_status,
            arc.escrow_locked,
            arc.review_outcome,
            arc.settlement_status,
            a.author_email,
            a.email_verified,
            s.title_storage_path,
            s.abstract_storage_path,
            s.names_storage_path,
            s.status AS submission_status,
            dc.name AS class_name,
            dd.name AS division_name,
            ds.name AS section_name,
            j.ojs_enabled,
            j.ojs_base_url,
            j.ojs_api_token,
            j.ojs_auth_method,
            j.ojs_timeout_ms,
            j.ojs_publish_mode,
            j.ojs_issue_default_id,
            j.ojs_section_default_id,
            j.ojs_section_unacceptable_id,
            j.ojs_galley_label_default
        FROM author_reviewer_contracts arc
        JOIN authors a
          ON a.id = arc.author_id
        JOIN submissions s
          ON s.id = arc.submission_id
         AND s.author_id = arc.author_id
        JOIN journals j
          ON j.id = arc.selected_journal_id
        LEFT JOIN dewey_class dc
          ON dc.code COLLATE utf8mb4_unicode_ci =
             s.class_code COLLATE utf8mb4_unicode_ci
        LEFT JOIN dewey_division dd
          ON dd.code COLLATE utf8mb4_unicode_ci =
             s.division_code COLLATE utf8mb4_unicode_ci
        LEFT JOIN dewey_section ds
          ON ds.code COLLATE utf8mb4_unicode_ci =
             s.section_code COLLATE utf8mb4_unicode_ci
        WHERE arc.id = 6
    `);

    assert.equal(rows.length, 1);

    const record = rows[0];

    assert.equal(Number(record.author_id), 14);
    assert.equal(Number(record.submission_id), 10);
    assert.equal(Number(record.reviewer_id), 16);
    assert.equal(Number(record.selected_journal_id), 7);
    assert.equal(record.contract_status, 'active');
    assert.equal(Number(record.escrow_locked), 1);
    assert.equal(record.review_outcome, 'acceptable');
    assert.equal(record.settlement_status, 'not_started');
    assert.equal(record.submission_status, 'uploaded');
    assert.equal(Number(record.email_verified), 1);
    assert.equal(Number(record.ojs_enabled), 1);
    assert.equal(record.ojs_auth_method, 'bearer');
    assert.equal(record.ojs_publish_mode, 'continuous');
    assert.ok(record.ojs_api_token);

    console.log('PASS: Trusted contract data verified');

    const repository =
        createPublicationRepository(db);

    const securityRepository =
        createSecurityRepository(repository);

    const gateway =
        createPublicationSecurityGateway({
            securityRepository
        });

    const [jobs] = await db.execute(`
        SELECT *
        FROM publication_jobs
        WHERE contract_id = 6
    `);

    assert.equal(jobs.length, 1);

    const job = jobs[0];

    assert.equal(Number(job.id), 2);
    assert.equal(Number(job.journal_id), 7);
    assert.equal(Number(job.ar_submission_id), 10);
    assert.equal(job.integration_type, 'ojs');

    assert.equal(
        job.integration_identifier,
        'ar-contract-6-submission-10-journal-7'
    );

    assert.equal(job.package_sha256, expectedHash);
    assert.equal(Number(job.package_bytes), 178500);

    const [clearances] = await db.execute(`
        SELECT
            status,
            original_sha256,
            original_bytes,
            candidate_sha256,
            candidate_bytes
        FROM publication_security_clearances
        WHERE publication_job_id = 2
    `);

    assert.equal(clearances.length, 1);

    const clearance = clearances[0];

    assert.equal(clearance.status, 'clean_cleared');
    assert.equal(clearance.original_sha256, expectedHash);
    assert.equal(clearance.candidate_sha256, expectedHash);
    assert.equal(Number(clearance.original_bytes), 178500);
    assert.equal(Number(clearance.candidate_bytes), 178500);

    console.log('PASS: Durable security clearance verified');

    const metadata = preparePublicationMetadata({
        record,
        uploadRoot
    });

    const author = prepareAuthorMetadata({
        record,
        uploadRoot
    });

    assert.equal(
        author.authorText.trim(),
        'Bruce Rout, MSc'
    );

    const contributors = [{
        givenName: 'Bruce',
        familyName: 'Rout',
        preferredPublicName: author.authorText.trim(),
        email: author.correspondenceEmail
    }];

    console.log('Publication metadata:', {
        title: metadata.title,
        keywords: metadata.keywords,
        sectionId: metadata.sectionId,
        contributorCount: contributors.length
    });

    const baseUrl =
        record.ojs_base_url.replace(/\/+$/, '');

    const base = new URL(baseUrl);

    assert.equal(base.protocol, 'https:');
    assert.equal(
        base.origin,
        'https://journal.alexandriareview.org'
    );
    assert.equal(base.pathname, '/index.php/arj');
    assert.ok(!base.username && !base.password);
    assert.ok(!base.search && !base.hash);

    const issueResponse = await fetch(
        baseUrl + '/api/v1/issues?count=100',
        {
            method: 'GET',
            headers: {
                Authorization:
                    'Bearer ' + record.ojs_api_token,
                Accept: 'application/json'
            },
            redirect: 'error',
            signal: AbortSignal.timeout(30000)
        }
    );

    assert.equal(issueResponse.status, 200);

    const inventory = await issueResponse.json();

    const issues = Array.isArray(inventory)
        ? inventory
        : inventory.items;

    assert.ok(Array.isArray(issues));
    assert.ok(issues.length < 100);

    if (inventory.itemsMax !== undefined) {
        assert.equal(
            Number(inventory.itemsMax),
            issues.length
        );
    }

    const eligible = issues.filter(
        issue => issue.published === true
    );

    let selected;

    if (record.ojs_issue_default_id !== null) {
        selected = eligible.find(issue =>
            String(issue.id) ===
            String(record.ojs_issue_default_id)
        );

        assert.ok(selected);
    } else {
        assert.equal(
            eligible.length,
            1,
            'Continuous publication issue is ambiguous'
        );

        selected = eligible[0];
    }

    const remoteIssueId = String(selected.id);

    assert.match(remoteIssueId, /^[1-9]\d*$/);

    console.log('PASS: Published issue selected:', {
        remoteIssueId
    });

    const adapter = createOjsAdapter({
        baseUrl,
        token: record.ojs_api_token,
        timeoutMs: Number(
            record.ojs_timeout_ms || 30000
        ),

        fetchImpl: async (url, options = {}) => {
            const parsed = new URL(url);

            assert.equal(parsed.origin, base.origin);

            console.log(
                'OJS:',
                options.method || 'GET',
                parsed.pathname
            );

            const response = await fetch(url, options);

            console.log(
                'OJS response:',
                response.status
            );

            return response;
        }
    });

    const executor = createPublicationExecutor({
        repository,
        gateway
    });

    if (
        job.status === 'published' &&
        job.milestone === 'publication_verified'
    ) {
        console.log(
            'Publication already durably confirmed:',
            job.remote_publication_url
        );
    } else {
        assert.ok([
            'queued',
            'retry_pending',
            'scheduled'
        ].includes(job.status));

        console.log(
            '=== BEGIN ACTUAL JOURNAL PUBLICATION ==='
        );

        const result = await executor.execute({
            jobId: 2,
            source,
            adapter,
            metadata,
            sectionId: metadata.sectionId,
            locale: 'en',
            genreId: 1,

            completion: {
                contributors,
                userGroupId: 14,
                remoteIssueId,
                publishMode: record.ojs_publish_mode,
                galleyLabel:
                    record.ojs_galley_label_default ||
                    'PDF',
                baseUrl
            }
        });

        console.log(
            '=== PUBLICATION EXECUTION RESULT ==='
        );

        console.log(
            JSON.stringify(result, null, 2)
        );
    }

} catch (error) {
    console.error('Publication execution interrupted:', {
        name: error.name,
        code: error.code || null,
        message: error.message
    });

    process.exitCode = 1;

} finally {
    try {
        const [state] = await db.execute(`
            SELECT
                id,
                status,
                milestone,
                remote_submission_id,
                remote_publication_id,
                remote_submission_file_id,
                remote_galley_id,
                remote_galley_file_id,
                remote_issue_id,
                remote_publication_url,
                publication_verified_at,
                last_error_code
            FROM publication_jobs
            WHERE id = 2
        `);

        console.log('=== DURABLE PUBLICATION STATE ===');
        console.log(JSON.stringify(state, null, 2));

        const [events] = await db.execute(`
            SELECT
                id,
                event_type,
                milestone,
                attempt_number,
                created_at
            FROM publication_job_events
            WHERE publication_job_id = 2
            ORDER BY id
        `);

        console.log('=== PUBLICATION EVENT HISTORY ===');
        console.table(events);

        const [contract] = await db.execute(`
            SELECT
                contract_status,
                escrow_locked,
                settlement_status
            FROM author_reviewer_contracts
            WHERE id = 6
        `);

        console.log('=== CONTRACT STATE ===');
        console.log(contract);

    } finally {
        await db.end();
    }
}
