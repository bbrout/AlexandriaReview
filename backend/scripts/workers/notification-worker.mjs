import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

import {
    createPublicationRepository
} from '../../lib/publication/repository.js';

import {
    createNotificationRepository
} from '../../lib/publication/notification-repository.js';

import {
    createNotificationService
} from '../../lib/services/notification-service.js';

import {
    createMailer
} from '../../lib/mailer.js';

dotenv.config({
    path: '/root/alexandria-review/.env'
});

const mode = process.argv[2] || '--inspect';

if (!['--inspect', '--run'].includes(mode)) {
    throw new Error('notification_worker_mode_invalid');
}

const intervalMs = 15000;
const batchLimit = 20;
const deliveryLimit = 60;

let stopping = false;
let wake = null;

function stop() {
    stopping = true;

    if (wake) {
        wake();
    }
}

process.once('SIGTERM', stop);
process.once('SIGINT', stop);

function sleep(ms) {
    if (stopping) {
        return Promise.resolve();
    }

    return new Promise(resolve => {
        const timer = setTimeout(() => {
            wake = null;
            resolve();
        }, ms);

        wake = () => {
            clearTimeout(timer);
            wake = null;
            resolve();
        };
    });
}

function log(event, details = {}) {
    console.log(JSON.stringify({
        timestamp: new Date().toISOString(),
        component: 'publication-notifications',
        event,
        ...details
    }));
}

function errorCode(error) {
    const value =
        error?.code || error?.message;

    return (
        typeof value === 'string' &&
        /^[a-zA-Z0-9_]{1,128}$/.test(value)
    )
        ? value
        : 'notification_worker_error';
}

const db = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    connectionLimit: 4,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'Z'
});

try {
    const [identity] = await db.execute(
        'SELECT DATABASE() AS db'
    );

    if (
        identity.length !== 1 ||
        identity[0].db !== 'alexandr_alexandria'
    ) {
        throw new Error(
            'notification_worker_database_invalid'
        );
    }

    log('database_verified');

    const publicationRepository =
        createPublicationRepository(db);

    const repository =
        createNotificationRepository({
            db,
            publicationRepository
        });

    if (mode === '--inspect') {
        const [tables] = await db.execute(`
            SELECT TABLE_NAME AS name
            FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME IN (
                  'publication_notifications',
                  'publication_notification_configuration'
              )
            ORDER BY TABLE_NAME
        `);

        log('inspection_complete', {
            notificationTables: tables.length,
            transmissionEnabled: false
        });

    } else {
        const boundary =
            await repository.readActivationBoundary();

        log('activation_boundary_verified', {
            boundary
        });

        const { sendMailChecked } =
            createMailer({
                verify: false
            });

        const service =
            createNotificationService({
                repository,
                sendMailChecked
            });

        log('worker_started', {
            intervalMs,
            batchLimit,
            deliveryLimit
        });

        let discoveryCursor = null;

        while (!stopping) {
            let discovered = 0;
            let created = 0;
            let failedCreation = 0;
            let processed = 0;

            try {
                const eligible =
                    await repository.findEligiblePublications({
                        limit: batchLimit,
                        afterEventId: discoveryCursor
                    });

                discovered = eligible.length;

                discoveryCursor =
                    eligible.length < batchLimit
                        ? null
                        : String(
                            eligible[
                                eligible.length - 1
                            ].confirmation_event_id
                        );

                for (const job of eligible) {
                    if (stopping) {
                        break;
                    }

                    try {
                        const result =
                            await repository.createNotifications(
                                job.publication_job_id
                            );

                        created += result.created || 0;

                        failedCreation +=
                            result.failed || 0;

                    } catch (error) {
                        log('notification_creation_error', {
                            publicationJobId:
                                job.publication_job_id,
                            code: errorCode(error)
                        });
                    }
                }

            } catch (error) {
                log('notification_discovery_error', {
                    code: errorCode(error)
                });
            }

            for (
                let i = 0;
                i < deliveryLimit && !stopping;
                i++
            ) {
                try {
                    const result =
                        await service.deliverNext();

                    if (!result.processed) {
                        break;
                    }

                    processed++;

                    log('notification_processed', {
                        notificationId:
                            result.notificationId,
                        publicationJobId:
                            result.publicationJobId,
                        role: result.role,
                        status: result.status
                    });

                } catch (error) {
                    log('notification_delivery_error', {
                        code: errorCode(error)
                    });

                    break;
                }
            }

            log('cycle_complete', {
                discovered,
                created,
                failedCreation,
                processed
            });

            await sleep(intervalMs);
        }

        log('worker_stopped');
    }

} catch (error) {
    log('worker_fatal_error', {
        code: errorCode(error)
    });

    process.exitCode = 1;

} finally {
    await db.end();
}
