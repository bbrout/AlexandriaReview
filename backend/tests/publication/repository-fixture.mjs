import assert from "node:assert/strict";
import fs from "node:fs";

import {
    normalizeClearance
} from "../../lib/publication/security-clearance.js";

import {
    createPublicationRepository
} from "../../lib/publication/repository.js";

export function fixture({ security = false } = {}) {
    const input = {
        contractId: 6,
        journalId: 7,
        submissionId: 20,
        integrationType: "ojs",
        integrationIdentifier: "ar-contract-6",
        packageSha256: "ab".repeat(32),
        packageBytes: 120000
    };

    let prepared = null;

    if (security) {
        const stage = (() => {
        const directory = process.env.AR_SECURITY_TEST_STAGE;
        if (!directory) {
            throw new Error(
                "AR_SECURITY_TEST_STAGE missing: run tests/run-backend-regressions.sh"
            );
        }
        return directory;
    })();

        prepared = JSON.parse(
            fs.readFileSync(
                stage + "/clearance-clean-evidence.json",
                "utf8"
            )
        );

        input.packageSha256 = prepared.report.original.sha256;
        input.packageBytes = prepared.report.original.bytes;
    }

    const state = {
        contracts: [{
            id: 6,
            submission_id: 20,
            selected_journal_id: 7,
            contract_status: "active",
            settlement_status: "not_started",
            escrow_locked: 1,
            fulfilled_at: null
        }],
        jobs: [],
        clearances: [],
        events: [],
        obligations: [],
        now: 1000000
    };

    const queries = [];
    const calls = [];

    let snapshot = null;

    function active(job) {
        return job.lock_expires_at !== null &&
            job.lock_expires_at > state.now;
    }

    function owned(job, token) {
        return job &&
            job.lock_token === token &&
            active(job) &&
            job.status === "running";
    }

    function findJob(id) {
        return state.jobs.find(
            job => String(job.id) === String(id)
        );
    }

    async function execute(sql, params = []) {
        const q = sql.replace(/\s+/g, " ").trim();

        queries.push({
            sql: q,
            params: structuredClone(params)
        });

        let rows;

        if (q.startsWith("SELECT")) {
            if (q.includes("FROM author_reviewer_contracts")) {
                rows = state.contracts.filter(
                    c => String(c.id) === String(params[0])
                );

            } else if (q.includes("FROM settlement_obligations")) {
                rows = state.obligations.filter(
                    o => String(o.contract_id) === String(params[0])
                );

            } else if (
                q.includes("FROM publication_security_clearances")
            ) {
                assert.match(q, /FOR UPDATE/);

                rows = state.clearances.filter(
                    row => String(row.publication_job_id) ===
                        String(params[0])
                );

            } else if (
                q.includes("COUNT(*) AS failure_count") &&
                q.includes("FROM publication_job_events")
            ) {
                rows = [{
                    failure_count: state.events.filter(event =>
                        String(event.publication_job_id) ===
                            String(params[0]) &&
                        ["retry_scheduled", "job_blocked"]
                            .includes(event.event_type) &&
                        event.event_data.errorCode === params[1]
                    ).length
                }];

            } else if (q.includes("FROM publication_jobs")) {
                rows = state.jobs.filter(job =>
                    q.includes("WHERE contract_id = ?")
                        ? String(job.contract_id) === String(params[0])
                        : String(job.id) === String(params[0])
                );

                if (q.includes("AND lock_token = ?")) {
                    rows = rows.filter(
                        job => owned(job, params[1])
                    );
                }

                if (q.includes("AS lock_active")) {
                    rows = rows.map(job => ({
                        ...job,
                        lock_active: Number(active(job))
                    }));
                }

            } else {
                throw new Error("Unexpected SELECT: " + q);
            }

            return [structuredClone(rows)];
        }

        if (q.startsWith("INSERT INTO publication_jobs ")) {
            const [
                contractId,
                journalId,
                submissionId,
                integrationType,
                integrationIdentifier,
                packageSha256,
                packageBytes
            ] = params;

            if (state.jobs.some(job =>
                job.contract_id === contractId ||
                job.integration_identifier === integrationIdentifier
            )) {
                throw new Error("Duplicate publication identity");
            }

            const job = {
                id: state.jobs.length + 1,
                contract_id: contractId,
                journal_id: journalId,
                ar_submission_id: submissionId,
                integration_type: integrationType,
                integration_identifier: integrationIdentifier,
                package_sha256: packageSha256,
                package_bytes: packageBytes,
                remote_submission_id: null,
                remote_publication_id: null,
                remote_submission_file_id: null,
                remote_galley_id: null,
                remote_galley_file_id: null,
                remote_issue_id: null,
                milestone: "package_prepared",
                status: "queued",
                attempt_count: 0,
                lock_token: null,
                lock_expires_at: null,
                next_attempt_at: null,
                last_error_code: null,
                last_error_message: null,
                remote_publication_url: null,
                remote_published_at: null,
                publication_verified_at: null,
                settlement_completed_at: null
            };

            state.jobs.push(job);

            if (prepared) {
                state.clearances.push({
                    publication_job_id: job.id,
                    ...normalizeClearance(job, prepared),
                    approved_by_reviewer_id: null,
                    approved_at: null
                });
            }

            return [{
                affectedRows: 1,
                insertId: job.id
            }];
        }

        if (q.startsWith("INSERT INTO publication_job_events")) {
            state.events.push({
                publication_job_id: params[0],
                event_type: params[1],
                milestone: params[2],
                attempt_number: params[3],
                event_data: JSON.parse(params[4])
            });

            return [{ affectedRows: 1 }];
        }

        if (q.startsWith("UPDATE publication_jobs SET lock_token = ?")) {
            const [token, seconds, id] = params;
            const job = findJob(id);

            if (!job ||
                (job.next_attempt_at !== null &&
                 job.next_attempt_at > state.now)) {
                return [{ affectedRows: 0 }];
            }

            job.lock_token = token;
            job.lock_expires_at = state.now + seconds;
            job.attempt_count++;
            job.status = "running";

            return [{ affectedRows: 1 }];
        }

        if (q.startsWith("UPDATE publication_jobs SET lock_expires_at")) {
            const [seconds, id, token] = params;
            const job = findJob(id);

            if (!owned(job, token)) {
                return [{ affectedRows: 0 }];
            }

            job.lock_expires_at = state.now + seconds;

            return [{ affectedRows: 1 }];
        }


        if (q.startsWith("UPDATE publication_jobs SET milestone = ?")) {
            const id = params[params.length - 2];
            const token = params[params.length - 1];
            const job = findJob(id);

            if (!owned(job, token)) {
                return [{ affectedRows: 0 }];
            }

            const assignments = q
                .split(" SET ")[1]
                .split(" WHERE ")[0]
                .split(", ");

            assert.equal(
                assignments.length,
                params.length - 2
            );

            assignments.forEach((assignment, index) => {
                const match = assignment.match(
                    /^([a-z_]+) = \?$/
                );

                assert.ok(match, assignment);
                assert.ok(Object.hasOwn(job, match[1]));

                job[match[1]] = params[index];
            });

            return [{ affectedRows: 1 }];
        }

        if (q.startsWith("UPDATE publication_jobs SET status = ?")) {
            const [
                status,
                errorCode,
                errorMessage,
                retrySeconds,
                id,
                token
            ] = params;

            const job = findJob(id);

            if (!owned(job, token)) {
                return [{ affectedRows: 0 }];
            }

            job.status = status;
            job.last_error_code = errorCode;
            job.last_error_message = errorMessage;

            job.next_attempt_at =
                retrySeconds === null
                    ? null
                    : state.now + retrySeconds;

            job.lock_token = null;
            job.lock_expires_at = null;

            return [{ affectedRows: 1 }];
        }


        if (q.startsWith(
            "UPDATE publication_jobs SET milestone = 'publication_verified'"
        )) {
            const [url, publishedAt, id, token] = params;
            const job = findJob(id);

            if (!owned(job, token)) {
                return [{ affectedRows: 0 }];
            }

            Object.assign(job, {
                milestone: "publication_verified",
                status: "published",
                remote_publication_url: url,
                remote_published_at: publishedAt,
                publication_verified_at: state.now,
                last_error_code: null,
                last_error_message: null,
                next_attempt_at: null,
                lock_token: null,
                lock_expires_at: null
            });

            return [{ affectedRows: 1 }];
        }

        if (q.startsWith(
            "UPDATE publication_jobs SET status = 'settled'"
        )) {
            const job = findJob(params[0]);

            if (
                !job ||
                job.status !== "published" ||
                job.milestone !== "publication_verified" ||
                job.settlement_completed_at !== null ||
                job.lock_token !== null ||
                job.lock_expires_at !== null
            ) {
                return [{ affectedRows: 0 }];
            }

            Object.assign(job, {
                status: "settled",
                milestone: "settlement_completed",
                settlement_completed_at: state.now,
                last_error_code: null,
                last_error_message: null,
                next_attempt_at: null
            });

            return [{ affectedRows: 1 }];
        }

        throw new Error("Unexpected SQL: " + q);
    }

    const connection = {
        execute,

        async beginTransaction() {
            assert.equal(snapshot, null);
            snapshot = structuredClone(state);
            calls.push("begin");
        },

        async commit() {
            snapshot = null;
            calls.push("commit");
        },

        async rollback() {
            assert.notEqual(snapshot, null);
            Object.assign(state, snapshot);
            snapshot = null;
            calls.push("rollback");
        },

        release() {
            calls.push("release");
        },

        destroy() {
            calls.push("destroy");
        }
    };

    const repository = createPublicationRepository({
        execute,
        async getConnection() {
            return connection;
        }
    });

    return {
        input,
        state,
        queries,
        calls,
        connection,
        repository,

        async create(overrides = {}) {
            return repository.createJob({
                ...input,
                ...overrides
            });
        },

        async seed(overrides = {}) {
            await repository.createJob(input);
            Object.assign(state.jobs[0], overrides);
            return state.jobs[0];
        }
    };
}
