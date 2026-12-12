import mysql from 'mysql2/promise';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import {
    createPublicationRepository
} from '../../lib/publication/repository.js';

import {
    createMetadataRepository,
    encodeMetadataSnapshot
} from '../../lib/publication/metadata-repository.js';

import {
    createNotificationRepository
} from '../../lib/publication/notification-repository.js';

import {
    createNotificationService
} from '../../lib/services/notification-service.js';

const db = mysql.createPool({
    socketPath: '/run/mysqld/mysqld.sock',
    user: 'root',
    database: 'ar_market_regression',
    connectionLimit: 8,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'Z'
});

const fixtureId = 900001;
const packageHash = 'a'.repeat(64);
const configurationHash = 'b'.repeat(64);
const fixtureIdentifier =
    'notification-test-' + randomUUID();

let contractId;
let jobId;
let boundaryInstalled = false;
let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:', message);
}

async function rows(sql, params = []) {
    const [result] = await db.execute(sql, params);
    return result;
}

const publicationRepository =
    createPublicationRepository(db);

const metadataRepository =
    createMetadataRepository({
        db,
        publicationRepository
    });

const repository =
    createNotificationRepository({
        db,
        publicationRepository,
        metadataRepository
    });

try {
    const [identity] = await rows(`
        SELECT DATABASE() AS db,
               CURRENT_USER() AS account
    `);

    assert.equal(
        identity.db,
        'ar_market_regression'
    );

    assert.equal(
        identity.account,
        'root@localhost'
    );

    pass('Local regression database identity verified');

    for (const table of [
        'publication_notifications',
        'publication_notification_configuration'
    ]) {
        const [result] = await rows(
            'SELECT COUNT(*) AS total FROM ' + table
        );

        assert.equal(Number(result.total), 0);
    }

    const [existing] = await rows(`
        SELECT COUNT(*) AS total
        FROM author_reviewer_contracts
        WHERE author_id = ?
    `, [fixtureId]);

    assert.equal(Number(existing.total), 0);

    const recipients = await rows(`
        SELECT
            a.author_email,
            r.email AS reviewer_email,
            COALESCE(
                j.ojs_contact_email,
                j.contact_email
            ) AS journal_email
        FROM authors a
        CROSS JOIN reviewers r
        CROSS JOIN journals j
        WHERE a.id = ?
          AND r.id = ?
          AND j.id = ?
    `, [
        fixtureId,
        fixtureId,
        fixtureId
    ]);

    assert.equal(recipients.length, 1);

    for (const email of Object.values(recipients[0])) {
        assert.equal(typeof email, 'string');
        assert.ok(email.trim().length > 0);
    }

    pass('Synthetic recipient associations verified');

    const contract = await rows(`
        INSERT INTO author_reviewer_contracts (
            author_id,
            reviewer_id,
            submission_id,
            selected_journal_id,
            agreed_eth,
            contract_status,
            review_outcome,
            created_from_blacklist_id
        )
        VALUES (
            ?, ?, ?, ?,
            '0.05000000',
            'fulfilled',
            'acceptable',
            ?
        )
    `, [
        fixtureId,
        fixtureId,
        fixtureId,
        fixtureId,
        fixtureId
    ]);

    contractId = String(contract.insertId);

    const job = await rows(`
        INSERT INTO publication_jobs (
            contract_id,
            journal_id,
            ar_submission_id,
            integration_type,
            integration_identifier,
            package_sha256,
            package_bytes,
            status,
            milestone
        )
        VALUES (
            ?, ?, ?, 'ojs', ?, ?, 1000,
            'queued', 'package_prepared'
        )
    `, [
        contractId,
        fixtureId,
        fixtureId,
        fixtureIdentifier,
        packageHash
    ]);

    jobId = String(job.insertId);

    pass('Synthetic contract and publication job created');

    await rows(`
        INSERT INTO publication_job_configuration (
            publication_job_id,
            configuration_version,
            configuration_sha256,
            configuration_json
        )
        VALUES (?, 1, ?, ?)
    `, [
        jobId,
        configurationHash,
        JSON.stringify({
            syntheticNotificationTest: true
        })
    ]);

    const encoded = encodeMetadataSnapshot({
        metadataVersion: 1,
        jobId: Number(jobId),
        packageSha256: packageHash,
        configurationSha256: configurationHash,

        metadata: {
            title: 'Synthetic Publication Notification Test',
            abstract: 'Local integration test only.',
            keywords: ['integration test'],
            sectionId: 1,
            reviewOutcome: 'acceptable'
        },

        contributors: [{
            preferredPublicName: 'Synthetic Author',
            givenName: 'Synthetic',
            familyName: 'Author',
            email: 'author@example.invalid'
        }]
    });

    await rows(`
        INSERT INTO publication_job_metadata (
            publication_job_id,
            metadata_version,
            metadata_sha256,
            metadata_json
        )
        VALUES (?, 1, ?, ?)
    `, [
        jobId,
        encoded.sha256,
        encoded.json
    ]);

    const snapshot =
        await metadataRepository.read(jobId);

    assert.equal(
        snapshot.metadata.title,
        'Synthetic Publication Notification Test'
    );

    pass('Actual metadata encoding and recovery verified');

    const [boundary] = await rows(`
        SELECT COALESCE(MAX(id), 0) AS event_id
        FROM publication_job_events
    `);

    await rows(`
        INSERT INTO publication_notification_configuration (
            id,
            activation_event_id
        )
        VALUES (1, ?)
    `, [boundary.event_id]);

    boundaryInstalled = true;

    assert.equal(
        await repository.readActivationBoundary(),
        String(boundary.event_id)
    );

    pass('Durable activation boundary verified');

    assert.deepEqual(
        await repository.findEligiblePublications(),
        []
    );

    assert.equal(
        await repository.claimNotification(),
        null
    );

    pass('Unverified publication produces no notification');

    await publicationRepository.withTransaction(
        async connection => {
            await connection.execute(`
                UPDATE publication_jobs
                SET status = 'published',
                    milestone = 'publication_verified',
                    remote_publication_url = ?,
                    remote_published_at = UTC_TIMESTAMP(),
                    publication_verified_at = UTC_TIMESTAMP()
                WHERE id = ?
            `, [
                'https://journal.example.invalid/article/test',
                jobId
            ]);

            await connection.execute(`
                INSERT INTO publication_job_events (
                    publication_job_id,
                    event_type,
                    milestone
                )
                VALUES (
                    ?,
                    'publication_confirmed',
                    'publication_verified'
                )
            `, [jobId]);
        }
    );

    const eligible =
        await repository.findEligiblePublications();

    assert.equal(eligible.length, 1);

    assert.equal(
        String(eligible[0].publication_job_id),
        jobId
    );

    pass('Verified publication discovered');

    const creation = await Promise.all([
        repository.createNotifications(jobId),
        repository.createNotifications(jobId),
        repository.createNotifications(jobId)
    ]);

    assert.equal(
        creation.reduce(
            (sum, result) => sum + result.created,
            0
        ),
        3
    );

    const pending = await rows(`
        SELECT *
        FROM publication_notifications
        WHERE publication_job_id = ?
        ORDER BY id
    `, [jobId]);

    assert.equal(pending.length, 3);

    assert.equal(
        new Set(
            pending.map(row => row.recipient_role)
        ).size,
        3
    );

    assert.ok(
        pending.every(
            row => row.status === 'pending'
        )
    );

    pass('Concurrent creation produces exactly three notifications');

    assert.deepEqual(
        await repository.findEligiblePublications(),
        []
    );

    pass('Complete notification set excluded from discovery');

    const transmissions = [];

    const service = createNotificationService({
        repository,

        // Simulated SMTP. No mailer or network connection.
        async sendMailChecked(to, subject, body) {
            transmissions.push({
                to,
                subject,
                body
            });

            return {
                accepted: [to],
                rejected: [],
                messageId:
                    '<' + randomUUID() + '@example.invalid>'
            };
        }
    });

    const deliveries = await Promise.all([
        service.deliverNext(),
        service.deliverNext(),
        service.deliverNext(),
        service.deliverNext(),
        service.deliverNext()
    ]);

    assert.equal(
        deliveries.filter(
            result => result.processed
        ).length,
        3
    );

    assert.equal(transmissions.length, 3);

    pass('Concurrent delivery reserves each notification once');

    const completed = await rows(`
        SELECT *
        FROM publication_notifications
        WHERE publication_job_id = ?
        ORDER BY id
    `, [jobId]);

    assert.equal(completed.length, 3);

    for (const record of completed) {
        assert.equal(record.status, 'sent');
        assert.equal(Number(record.attempt_count), 1);
        assert.ok(record.attempt_token);
        assert.ok(record.attempt_started_at);
        assert.ok(record.smtp_message_id);
        assert.ok(record.sent_at);
        assert.equal(record.last_error_code, null);
    }

    assert.equal(
        new Set(
            completed.map(row => row.attempt_token)
        ).size,
        3
    );

    pass('All three simulated SMTP outcomes durably recorded');

    for (const record of completed) {
        const recovered =
            await repository.recordNotificationOutcome({
                id: String(record.id),
                attemptToken: record.attempt_token,
                status: 'sent',
                messageId: record.smtp_message_id
            });

        assert.equal(recovered.recorded, true);
        assert.equal(recovered.advanced, false);
    }

    pass('Actual database outcome recovery is idempotent');

    assert.deepEqual(
        await service.deliverNext(),
        { processed: false }
    );

    assert.equal(transmissions.length, 3);

    pass('Completed notifications cannot be retransmitted');

    console.log(
        'Integration assertions passed:', passed
    );

} finally {
    try {
        if (jobId) {
            for (const table of [
                'publication_notifications',
                'publication_job_metadata',
                'publication_job_configuration',
                'publication_job_events'
            ]) {
                await rows(
                    'DELETE FROM ' + table +
                    ' WHERE publication_job_id = ?',
                    [jobId]
                );
            }

            await rows(`
                DELETE FROM publication_jobs
                WHERE id = ?
                  AND integration_identifier = ?
            `, [
                jobId,
                fixtureIdentifier
            ]);
        }

        if (contractId) {
            await rows(`
                DELETE FROM author_reviewer_contracts
                WHERE id = ?
                  AND author_id = ?
            `, [
                contractId,
                fixtureId
            ]);
        }

        if (boundaryInstalled) {
            await rows(`
                DELETE FROM
                    publication_notification_configuration
                WHERE id = 1
            `);
        }

        console.log('PASS: Synthetic fixtures removed');

    } finally {
        await db.end();
    }
}
