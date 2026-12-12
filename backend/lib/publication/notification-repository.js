import { randomUUID } from 'node:crypto';

import {
    createPublicationRepository
} from './repository.js';

import {
    createMetadataRepository
} from './metadata-repository.js';

import {
    buildPublicationNotifications
} from '../emailTemplates.js';

export function createNotificationRepository({
    db,
    publicationRepository = createPublicationRepository(db),
    metadataRepository = createMetadataRepository({
        db,
        publicationRepository
    })
} = {}) {
    if (
        typeof db?.execute !== 'function' ||
        typeof publicationRepository?.withTransaction !== 'function' ||
        typeof metadataRepository?.read !== 'function'
    ) {
        throw new Error(
            'notification_repository_dependencies_invalid'
        );
    }

    async function readActivationBoundary() {
        const [rows] = await db.execute(`
            SELECT activation_event_id
            FROM publication_notification_configuration
            WHERE id = 1
        `);

        if (
            rows.length !== 1 ||
            !/^\d+$/.test(
                String(rows[0].activation_event_id)
            )
        ) {
            throw new Error(
                'notification_activation_boundary_missing'
            );
        }

        return String(rows[0].activation_event_id);
    }

    async function findEligiblePublications({
        limit = 20,
        afterEventId = null
    } = {}) {
        if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 100
        ) {
            throw new Error(
                'notification_batch_limit_invalid'
            );
        }

        if (
            afterEventId !== null &&
            (
                !['number', 'string'].includes(
                    typeof afterEventId
                ) ||
                (
                    typeof afterEventId === 'number' &&
                    !Number.isSafeInteger(afterEventId)
                ) ||
                !/^\d+$/.test(String(afterEventId)) ||
                BigInt(afterEventId) >
                    18446744073709551615n
            )
        ) {
            throw new Error(
                'notification_discovery_cursor_invalid'
            );
        }

        const boundary =
            await readActivationBoundary();

        const lowerBound =
            afterEventId !== null &&
            BigInt(afterEventId) > BigInt(boundary)
                ? String(afterEventId)
                : boundary;

        const [rows] = await db.execute(`
            SELECT
                p.id AS publication_job_id,
                MIN(e.id) AS confirmation_event_id
            FROM publication_job_events e
            JOIN publication_jobs p
                ON p.id = e.publication_job_id
            WHERE e.id > ?
              AND e.event_type = 'publication_confirmed'
              AND p.publication_verified_at IS NOT NULL
              AND p.remote_publication_url IS NOT NULL
              AND p.status IN ('published', 'settled')
              AND (
                  SELECT COUNT(*)
                  FROM publication_notifications n
                  WHERE n.publication_job_id = p.id
              ) < 3
            GROUP BY p.id
            ORDER BY MIN(e.id)
            LIMIT ?
        `, [lowerBound, limit]);

        return rows;
    }

    async function createNotifications(jobId) {
        if (
            !/^[1-9]\d*$/.test(String(jobId)) ||
            !Number.isSafeInteger(Number(jobId))
        ) {
            throw new Error(
                'notification_job_identifier_invalid'
            );
        }

        const id = Number(jobId);

        const boundary =
            await readActivationBoundary();

        const snapshot =
            await metadataRepository.read(id);

        return publicationRepository.withTransaction(
            async connection => {
                const [jobs] = await connection.execute(`
                    SELECT
                        id,
                        contract_id,
                        journal_id,
                        ar_submission_id,
                        package_sha256,
                        status,
                        milestone,
                        publication_verified_at,
                        remote_publication_url
                    FROM publication_jobs
                    WHERE id = ?
                    FOR UPDATE
                `, [id]);

                if (jobs.length !== 1) {
                    throw new Error(
                        'notification_publication_job_missing'
                    );
                }

                const job = jobs[0];

                const verified =
                    (
                        job.status === 'published' &&
                        job.milestone === 'publication_verified'
                    ) ||
                    (
                        job.status === 'settled' &&
                        job.milestone === 'settlement_completed'
                    );

                if (
                    !verified ||
                    !job.publication_verified_at ||
                    !job.remote_publication_url
                ) {
                    return {
                        eligible: false,
                        created: 0
                    };
                }

                const [events] = await connection.execute(`
                    SELECT id
                    FROM publication_job_events
                    WHERE publication_job_id = ?
                      AND event_type = 'publication_confirmed'
                      AND milestone = 'publication_verified'
                    ORDER BY id
                `, [id]);

                if (events.length !== 1) {
                    throw new Error(
                        'notification_confirmation_event_invalid'
                    );
                }

                if (
                    BigInt(events[0].id) <=
                    BigInt(boundary)
                ) {
                    return {
                        eligible: false,
                        created: 0
                    };
                }

                const [existing] =
                    await connection.execute(`
                        SELECT recipient_role
                        FROM publication_notifications
                        WHERE publication_job_id = ?
                        FOR UPDATE
                    `, [id]);

                const existingRoles = new Set(
                    existing.map(row => row.recipient_role)
                );

                if (existingRoles.size === 3) {
                    return {
                        eligible: true,
                        created: 0
                    };
                }

                if (
                    !snapshot ||
                    snapshot.jobId !== id ||
                    snapshot.packageSha256 !==
                        job.package_sha256
                ) {
                    throw new Error(
                        'notification_metadata_binding_invalid'
                    );
                }

                const [recipients] =
                    await connection.execute(`
                        SELECT
                            a.author_email,
                            r.email AS reviewer_email,
                            COALESCE(
                                j.ojs_contact_email,
                                j.contact_email
                            ) AS journal_email,
                            j.name AS journal_name
                        FROM author_reviewer_contracts c
                        LEFT JOIN authors a
                            ON a.id = c.author_id
                        LEFT JOIN reviewers r
                            ON r.id = c.reviewer_id
                        JOIN journals j
                            ON j.id = c.selected_journal_id
                        WHERE c.id = ?
                          AND c.submission_id = ?
                          AND c.selected_journal_id = ?
                    `, [
                        job.contract_id,
                        job.ar_submission_id,
                        job.journal_id
                    ]);

                if (recipients.length !== 1) {
                    throw new Error(
                        'notification_contract_binding_invalid'
                    );
                }

                const recipient = recipients[0];

                const messages =
                    buildPublicationNotifications({
                        contractId: job.contract_id,
                        title: snapshot.metadata.title,
                        journalName: recipient.journal_name,
                        publicationUrl:
                            job.remote_publication_url
                    });

                const addresses = {
                    author: recipient.author_email,
                    reviewer: recipient.reviewer_email,
                    journal: recipient.journal_email
                };

                let created = 0;
                let failed = 0;

                for (const message of messages) {
                    if (existingRoles.has(message.role)) {
                        continue;
                    }

                    const rawAddress =
                        addresses[message.role];

                    const address =
                        typeof rawAddress === 'string'
                            ? rawAddress.trim()
                            : '';

                    const validAddress =
                        address.length <= 320 &&
                        /^[^\s@,;<>:"\\()]+@[^\s@,;<>:"\\()]+\.[^\s@,;<>:"\\()]+$/
                            .test(address) &&
                        !/[\x00-\x1f\x7f]/.test(address);

                    const status =
                        validAddress ? 'pending' : 'failed';

                    const errorCode =
                        validAddress
                            ? null
                            : 'notification_recipient_invalid';

                    const [result] =
                        await connection.execute(`
                            INSERT INTO publication_notifications (
                                publication_job_id,
                                recipient_role,
                                recipient_email,
                                subject,
                                body,
                                status,
                                last_error_code
                            )
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                        `, [
                            id,
                            message.role,
                            validAddress ? address : '',
                            message.subject,
                            message.body,
                            status,
                            errorCode
                        ]);

                    if (result.affectedRows !== 1) {
                        throw new Error(
                            'notification_record_insert_failed'
                        );
                    }

                    created++;

                    if (!validAddress) {
                        failed++;
                    }
                }

                return {
                    eligible: true,
                    created,
                    failed
                };
            }
        );
    }

    async function claimNotification() {
        const boundary =
            await readActivationBoundary();

        return publicationRepository.withTransaction(
            async connection => {
                const [rows] =
                    await connection.execute(`
                        SELECT
                            n.id,
                            n.publication_job_id,
                            n.recipient_role,
                            n.recipient_email,
                            n.subject,
                            n.body,
                            n.attempt_count
                        FROM publication_notifications n
                        WHERE n.status = 'pending'
                          AND n.attempt_count = 0
                          AND n.attempt_token IS NULL
                          AND EXISTS (
                              SELECT 1
                              FROM publication_jobs p
                              WHERE p.id = n.publication_job_id
                                AND p.publication_verified_at
                                    IS NOT NULL
                                AND p.remote_publication_url
                                    IS NOT NULL
                                AND (
                                    (
                                        p.status = 'published'
                                        AND p.milestone =
                                            'publication_verified'
                                    )
                                    OR
                                    (
                                        p.status = 'settled'
                                        AND p.milestone =
                                            'settlement_completed'
                                    )
                                )
                          )
                          AND (
                              SELECT COUNT(*)
                              FROM publication_job_events e
                              WHERE e.publication_job_id =
                                    n.publication_job_id
                                AND e.event_type =
                                    'publication_confirmed'
                                AND e.milestone =
                                    'publication_verified'
                          ) = 1
                          AND EXISTS (
                              SELECT 1
                              FROM publication_job_events e
                              WHERE e.publication_job_id =
                                    n.publication_job_id
                                AND e.event_type =
                                    'publication_confirmed'
                                AND e.milestone =
                                    'publication_verified'
                                AND e.id > ?
                          )
                        ORDER BY n.id
                        LIMIT 1
                        FOR UPDATE
                    `, [boundary]);

                if (rows.length === 0) {
                    return null;
                }

                if (rows.length !== 1) {
                    throw new Error(
                        'notification_claim_result_invalid'
                    );
                }

                const notification = rows[0];

                const token = randomUUID();

                const [result] =
                    await connection.execute(`
                        UPDATE publication_notifications
                        SET status = 'sending',
                            attempt_count = attempt_count + 1,
                            attempt_token = ?,
                            attempt_started_at = UTC_TIMESTAMP(),
                            last_error_code = NULL
                        WHERE id = ?
                          AND status = 'pending'
                          AND attempt_count = 0
                          AND attempt_token IS NULL
                    `, [
                        token,
                        notification.id
                    ]);

                if (result.affectedRows !== 1) {
                    throw new Error(
                        'notification_claim_failed'
                    );
                }

                return Object.freeze({
                    id: notification.id,
                    publicationJobId:
                        notification.publication_job_id,
                    role: notification.recipient_role,
                    recipient: notification.recipient_email,
                    subject: notification.subject,
                    body: notification.body,
                    attemptToken: token,
                    attemptCount: 1
                });
            }
        );
    }

    async function recordNotificationOutcome({
        id,
        attemptToken,
        status,
        messageId = null,
        errorCode = null
    } = {}) {
        if (
            !['number', 'string'].includes(typeof id) ||
            !/^[1-9]\d*$/.test(String(id)) ||
            (
                typeof id === 'number' &&
                !Number.isSafeInteger(id)
            ) ||
            BigInt(id) > 18446744073709551615n
        ) {
            throw new Error(
                'notification_identifier_invalid'
            );
        }

        if (
            typeof attemptToken !== 'string' ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
                .test(attemptToken)
        ) {
            throw new Error(
                'notification_attempt_token_invalid'
            );
        }

        if (
            !['sent', 'failed', 'uncertain'].includes(status)
        ) {
            throw new Error(
                'notification_outcome_invalid'
            );
        }

        if (status === 'sent') {
            if (
                typeof messageId !== 'string' ||
                messageId.trim().length === 0 ||
                messageId.length > 255 ||
                /[\x00-\x1f\x7f]/.test(messageId) ||
                errorCode !== null
            ) {
                throw new Error(
                    'notification_success_evidence_invalid'
                );
            }
        } else {
            if (
                messageId !== null ||
                typeof errorCode !== 'string' ||
                !/^[a-zA-Z0-9_]{1,128}$/.test(errorCode)
            ) {
                throw new Error(
                    'notification_failure_evidence_invalid'
                );
            }
        }

        return publicationRepository.withTransaction(
            async connection => {
                const [rows] =
                    await connection.execute(`
                        SELECT
                            id,
                            status,
                            attempt_count,
                            attempt_token,
                            smtp_message_id,
                            sent_at,
                            last_error_code
                        FROM publication_notifications
                        WHERE id = ?
                        FOR UPDATE
                    `, [String(id)]);

                if (rows.length !== 1) {
                    throw new Error(
                        'notification_record_missing'
                    );
                }

                const record = rows[0];

                if (
                    Number(record.attempt_count) !== 1 ||
                    record.attempt_token !== attemptToken
                ) {
                    throw new Error(
                        'notification_attempt_ownership_invalid'
                    );
                }

                if (record.status !== 'sending') {
                    const identical =
                        record.status === status &&
                        record.smtp_message_id === messageId &&
                        record.last_error_code === errorCode &&
                        (
                            status === 'sent'
                                ? record.sent_at != null
                                : record.sent_at == null
                        );

                    if (identical) {
                        return Object.freeze({
                            recorded: true,
                            advanced: false,
                            status
                        });
                    }

                    throw new Error(
                        'notification_outcome_conflict'
                    );
                }

                const [result] =
                    await connection.execute(`
                        UPDATE publication_notifications
                        SET status = ?,
                            smtp_message_id = ?,
                            sent_at = CASE
                                WHEN ? = 'sent'
                                    THEN UTC_TIMESTAMP()
                                ELSE NULL
                            END,
                            last_error_code = ?
                        WHERE id = ?
                          AND status = 'sending'
                          AND attempt_count = 1
                          AND attempt_token = ?
                    `, [
                        status,
                        messageId,
                        status,
                        errorCode,
                        String(id),
                        attemptToken
                    ]);

                if (result.affectedRows !== 1) {
                    throw new Error(
                        'notification_outcome_recording_failed'
                    );
                }

                return Object.freeze({
                    recorded: true,
                    advanced: true,
                    status
                });
            }
        );
    }

    return Object.freeze({
        readActivationBoundary,
        findEligiblePublications,
        createNotifications,
        claimNotification,
        recordNotificationOutcome
    });
}
