import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { randomUUID } from 'node:crypto';

import {
    createPublicationRepository
} from '../../lib/publication/repository.js';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

import {
    verifyPublicPackage
} from '../../lib/publication/verify-public-package.js';

import {
    requireDurableClearance,
    requireCandidateEvidence
} from '../../lib/publication/security-enforcement.js';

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

const repository = createPublicationRepository(db);

const sha256 =
    'fe30764649eadf03b6eaca73c7f278b627558e04c9020bd4f8bd7f02a0caa25c';

const bytes = 178500;

function validateJob(job) {
    assert.equal(String(job.id), '2');
    assert.equal(String(job.contract_id), '6');
    assert.equal(String(job.ar_submission_id), '10');
    assert.equal(String(job.journal_id), '7');

    assert.equal(
        job.integration_identifier,
        'ar-contract-6-submission-10-journal-7'
    );

    assert.equal(job.package_sha256, sha256);
    assert.equal(Number(job.package_bytes), bytes);

    assert.equal(job.remote_submission_id, '54');
    assert.equal(job.remote_publication_id, '54');
    assert.equal(job.remote_galley_id, '33');
    assert.equal(job.remote_galley_file_id, '163');
    assert.equal(job.remote_issue_id, '1');
}

try {
    const [jobs] = await db.execute(`
        SELECT *
        FROM publication_jobs
        WHERE id = 2
    `);

    assert.equal(jobs.length, 1);
    validateJob(jobs[0]);

    const [journals] = await db.execute(`
        SELECT ojs_base_url, ojs_api_token
        FROM journals
        WHERE id = 7
          AND ojs_enabled = 1
    `);

    assert.equal(journals.length, 1);

    const journal = journals[0];

    const adapter = createOjsAdapter({
        baseUrl: journal.ojs_base_url,
        token: journal.ojs_api_token,
        timeoutMs: 30000,
        fetchImpl: async (url, options = {}) => {
            assert.equal(options.method || 'GET', 'GET');
            assert.ok(
                !new URL(url).pathname.endsWith('/publish')
            );
            return fetch(url, options);
        }
    });

    const verified = await adapter.verifyPublication({
        integrationIdentifier:
            'ar-contract-6-submission-10-journal-7',
        remoteSubmissionId: '54',
        remotePublicationId: '54',
        remoteGalleyId: '33',
        remoteGalleyFileId: '163',
        remoteIssueId: '1',
        sha256,
        bytes,
        publishMode: 'continuous'
    });

    assert.equal(verified.published, true);
    assert.equal(verified.verified, true);
    assert.equal(verified.issuePublished, true);
    assert.equal(verified.remoteSubmissionId, '54');
    assert.equal(verified.remotePublicationId, '54');
    assert.equal(verified.remoteGalleyId, '33');
    assert.equal(verified.remoteGalleyFileId, '163');
    assert.equal(verified.remoteIssueId, '1');
    assert.equal(verified.sha256, sha256);
    assert.equal(verified.bytes, bytes);

    const evidence = {
        submissionId: '54',
        publicationId: '54',
        galleyId: '33',
        issueId: '1',
        sha256,
        bytes,
        published: true,
        publishedAt: verified.publishedAt,
        publicationUrl: verified.publicationUrl
    };

    console.log('PASS: Authenticated publication verification');

    const publicProof = await verifyPublicPackage({
        baseUrl: journal.ojs_base_url,
        evidence
    });

    assert.equal(publicProof.verified, true);
    assert.equal(publicProof.sha256, sha256);
    assert.equal(publicProof.bytes, bytes);

    console.log('PASS: Anonymous public PDF verification');

    const recovery = await repository.withTransaction(
        async conn => {

            const [contracts] = await conn.execute(`
                SELECT *
                FROM author_reviewer_contracts
                WHERE id = 6
                FOR UPDATE
            `);

            assert.equal(contracts.length, 1);

            const contract = contracts[0];

            assert.equal(String(contract.author_id), '14');
            assert.equal(String(contract.submission_id), '10');
            assert.equal(String(contract.reviewer_id), '16');
            assert.equal(String(contract.selected_journal_id), '7');
            assert.equal(contract.contract_status, 'active');
            assert.equal(contract.settlement_status, 'not_started');
            assert.equal(Number(contract.escrow_locked), 1);

            const [rows] = await conn.execute(`
                SELECT *
                FROM publication_jobs
                WHERE id = 2
                FOR UPDATE
            `);

            assert.equal(rows.length, 1);

            const job = rows[0];

            validateJob(job);

            const candidate = await requireDurableClearance(
                conn, job
            );

            requireCandidateEvidence(candidate, evidence);

            if (
                job.status === 'published' &&
                job.milestone === 'publication_verified'
            ) {
                assert.equal(
                    job.remote_publication_url,
                    evidence.publicationUrl
                );

                return { alreadyConfirmed: true };
            }

            assert.equal(job.status, 'blocked');
            assert.equal(job.milestone, 'issue_assigned');
            assert.equal(
                job.last_error_code,
                'publication_execution_interrupted'
            );

            assert.equal(job.lock_token, null);
            assert.equal(job.lock_expires_at, null);

            const token = randomUUID();

            const [updated] = await conn.execute(`
                UPDATE publication_jobs
                SET status = 'running',
                    lock_token = ?,
                    lock_expires_at = TIMESTAMPADD(
                        SECOND, 600, UTC_TIMESTAMP()
                    ),
                    attempt_count = attempt_count + 1
                WHERE id = 2
                  AND status = 'blocked'
                  AND milestone = 'issue_assigned'
                  AND lock_token IS NULL
            `, [token]);

            assert.equal(updated.affectedRows, 1);

            await conn.execute(`
                INSERT INTO publication_job_events (
                    publication_job_id,
                    event_type,
                    milestone,
                    attempt_number,
                    event_data
                ) VALUES (
                    2,
                    'lock_acquired',
                    'issue_assigned',
                    ?,
                    ?
                )
            `, [
                Number(job.attempt_count) + 1,
                JSON.stringify({
                    previousStatus: 'blocked',
                    recoveryRequired: true,
                    recoveryReason:
                        'verified_existing_publication',
                    leaseSeconds: 600,
                    publicProof
                })
            ]);

            return {
                alreadyConfirmed: false,
                token
            };
        }
    );

    if (!recovery.alreadyConfirmed) {
        const result = await repository.confirmPublication(
            2,
            recovery.token,
            evidence
        );

        assert.equal(result.confirmed, true);
        assert.equal(result.job.status, 'published');
        assert.equal(
            result.job.milestone,
            'publication_verified'
        );
    }

    console.log('PASS: Durable publication confirmation');

    await repository.withTransaction(async conn => {
        const [jobs] = await conn.execute(`
            SELECT *
            FROM publication_jobs
            WHERE id = 2
            FOR UPDATE
        `);

        assert.equal(jobs.length, 1);
        validateJob(jobs[0]);

        assert.equal(jobs[0].status, 'published');
        assert.equal(
            jobs[0].milestone,
            'publication_verified'
        );

        const [rows] = await conn.execute(`
            SELECT id, status, published_at
            FROM submissions
            WHERE id = 10
              AND author_id = 14
            FOR UPDATE
        `);

        assert.equal(rows.length, 1);

        if (rows[0].status === 'published') {
            assert.ok(rows[0].published_at);
            return;
        }

        assert.ok([
            'uploaded',
            'submitted',
            'under_review',
            'reviewed'
        ].includes(rows[0].status));

        assert.equal(rows[0].published_at, null);

        const [updated] = await conn.execute(`
            UPDATE submissions
            SET status = 'published',
                published_at = ?
            WHERE id = 10
              AND author_id = 14
              AND published_at IS NULL
        `, [jobs[0].remote_published_at]);

        assert.equal(updated.affectedRows, 1);
    });

    console.log('PASS: AR submission marked published');

    const [state] = await db.execute(`
        SELECT
            p.id AS publication_job_id,
            p.status AS publication_status,
            p.milestone,
            p.remote_publication_url,
            p.publication_verified_at,
            s.status AS submission_status,
            s.published_at,
            c.contract_status,
            c.escrow_locked,
            c.settlement_status
        FROM publication_jobs p
        JOIN submissions s
          ON s.id = p.ar_submission_id
        JOIN author_reviewer_contracts c
          ON c.id = p.contract_id
        WHERE p.id = 2
    `);

    console.table(state);

    console.log('ALL PUBLICATION RECOVERY CHECKS PASSED');

} finally {
    await db.end();
}
