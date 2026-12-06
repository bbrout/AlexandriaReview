import {
    setTimeout as sleep
} from 'node:timers/promises';

import {
    readWorkerConfiguration
} from '../../lib/services/worker-configuration.js';

import {
    createWorkerFinancial
} from '../../lib/services/worker-financial.js';

import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

import {
    createPublicationContextLoader
} from '../../lib/services/publication-context.js';

import {
    createPublicationService
} from '../../lib/services/publication-service.js';

import {
    createSettlementService
} from '../../lib/services/settlement-service.js';

import {
    createQueueCoordinator
} from '../../lib/services/queue-coordinator.js';

dotenv.config({
    path: '/root/alexandria-review/.env',
    quiet: true
});

function requireState(condition, code) {
    if (!condition) {
        throw Object.assign(new Error(code), { code });
    }
}

function readInteger(name, fallback, minimum, maximum) {
    const raw = process.env[name] ?? String(fallback);

    requireState(
        /^\d+$/.test(raw),
        'invalid_' + name
    );

    const value = Number(raw);

    requireState(
        Number.isSafeInteger(value) &&
        value >= minimum &&
        value <= maximum,
        'invalid_' + name
    );

    return value;
}

function log(event, details = {}) {
    console.log(JSON.stringify({
        timestamp: new Date().toISOString(),
        event,
        ...details
    }));
}

const configuration = readWorkerConfiguration(
    process.argv.slice(2)
);

let stopping = false;
let financial = null;

const stopController = new AbortController();

function requestStop() {
    stopping = true;
    stopController.abort();
}

process.once('SIGTERM', requestStop);
process.once('SIGINT', requestStop);

for (const key of [
    'DB_HOST',
    'DB_USER',
    'DB_PASS',
    'DB_NAME'
]) {
    requireState(
        typeof process.env[key] === 'string' &&
        process.env[key].length > 0,
        'missing_' + key
    );
}

const db = mysql.createPool({
    host: process.env.DB_HOST,
    port: readInteger('DB_PORT', 3306, 1, 65535),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 4,
    queueLimit: 20,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 10000
});

try {
    const [identity] = await db.execute(`
        SELECT
            DATABASE() AS database_name,
            UTC_TIMESTAMP() AS worker_utc_timestamp,
            @@session.time_zone AS session_timezone
    `);

    log('worker_database_connected', identity[0]);

    const contextLoader =
        createPublicationContextLoader({ db });

    const publicationService =
        createPublicationService({
            db,
            loadExecutionContext: contextLoader.load
        });

    financial = createWorkerFinancial({
        enabled: configuration.enableSettlement
    });

    const settlementService =
        createSettlementService({
            db,
            financial
        });

    const coordinator =
        createQueueCoordinator({
            db,
            publicationService,
            settlementService,
            enablePublication:
                configuration.enablePublication,
            enableSettlement:
                configuration.enableSettlement,
            batchSize: configuration.batchSize,
            onError: failure =>
                log('queue_job_error', failure)
        });

    log('worker_services_initialized', {
        mode: configuration.mode,
        publicationEnabled:
            configuration.enablePublication,
        settlementEnabled:
            configuration.enableSettlement
    });

    const [summary] = await db.execute(`
        SELECT
            status,
            milestone,
            COUNT(*) AS jobs
        FROM publication_jobs
        GROUP BY status, milestone
        ORDER BY status, milestone
    `);

    log('publication_queue_summary', {
        rows: summary
    });

    do {
        if (stopping) {
            break;
        }

        const result = await coordinator.runOnce();

        // Avoid logging signed transactions or other
        // sensitive execution material.

        log('queue_cycle_complete', {
            examined: result.examined,
            skipped: result.skipped,
            results: result.results.map(item => ({
                jobId: item.jobId,
                action: item.action
            }))
        });

        if (configuration.mode === 'inspect') {
            requireState(
                result.results.every(item =>
                    [
                        'publication_disabled',
                        'settlement_disabled',
                        'already_settled',
                        'blocked'
                    ].includes(item.action)
                ),
                'unexpected_inspection_result'
            );

            log('worker_inspection_passed');
        }

        if (
            configuration.mode !== 'run' ||
            stopping
        ) {
            break;
        }

        try {
            await sleep(
                configuration.intervalSeconds * 1000,
                undefined,
                { signal: stopController.signal }
            );
        } catch (error) {
            if (
                error.name !== 'AbortError' ||
                !stopping
            ) {
                throw error;
            }
        }

    } while (!stopping);

    log('worker_execution_complete', {
        mode: configuration.mode,
        stopping
    });

} catch (error) {
    log('worker_failed', {
        code: error.code || error.name,
        sqlState: error.sqlState || null,
        errno: error.errno || null,
        sqlMessage:
            error.code === 'ER_PARSE_ERROR'
                ? error.sqlMessage
                : undefined
    });

    process.exitCode = 1;

} finally {
    if (financial?.provider) {
        financial.provider.destroy();
    }

    await db.end();

    process.removeListener('SIGTERM', requestStop);
    process.removeListener('SIGINT', requestStop);
}
