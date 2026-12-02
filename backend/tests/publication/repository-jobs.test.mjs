import assert from "node:assert/strict";
import { fixture } from "./repository-fixture.mjs";

let passed = 0;

async function test(name, operation) {
    await operation();
    passed++;
    console.log("PASS: " + name);
}

await test("Missing job lookup returns null", async () => {
    const f = fixture();

    assert.equal(
        await f.repository.getJobById(1), null
    );

    assert.equal(
        await f.repository.getJobByContract(6), null
    );
});

await test("Valid publication job created", async () => {
    const f = fixture();
    const result = await f.create();

    assert.equal(result.created, true);
    assert.equal(result.job.contract_id, 6);
    assert.equal(result.job.journal_id, 7);
    assert.equal(result.job.ar_submission_id, 20);
    assert.equal(result.job.status, "queued");
    assert.equal(result.job.milestone, "package_prepared");
    assert.equal(result.job.package_sha256, f.input.packageSha256);
    assert.equal(result.job.package_bytes, f.input.packageBytes);
    assert.equal(f.state.events.length, 1);
    assert.equal(f.state.events[0].event_type, "job_created");
});

await test("Job retrieval by both identifiers", async () => {
    const f = fixture();
    const result = await f.create();

    assert.deepEqual(
        await f.repository.getJobById(1),
        result.job
    );

    assert.deepEqual(
        await f.repository.getJobByContract(6),
        result.job
    );
});

await test("Identical creation is idempotent", async () => {
    const f = fixture();

    const first = await f.create();
    const second = await f.create();

    assert.equal(second.created, false);
    assert.deepEqual(second.job, first.job);
    assert.equal(f.state.jobs.length, 1);
    assert.equal(f.state.events.length, 1);
});

for (const [field, value] of [
    ["integrationType", "janeway"],
    ["integrationIdentifier", "different-contract"],
    ["packageSha256", "cd".repeat(32)],
    ["packageBytes", 120001]
]) {
    await test("Conflicting job rejected: " + field, async () => {
        const f = fixture();

        await f.create();
        const before = structuredClone(f.state);

        await assert.rejects(
            f.create({ [field]: value }),
            /conflicting details/
        );

        assert.deepEqual(f.state, before);
    });
}

for (const [field, value] of [
    ["contractId", 0],
    ["journalId", -1],
    ["submissionId", 1.5],
    ["packageBytes", 0],
    ["contractId", Number.MAX_SAFE_INTEGER + 1],
    ["integrationType", "OJS"],
    ["integrationIdentifier", "invalid identifier"],
    ["packageSha256", "invalid"]
]) {
    await test("Invalid job field rejected: " + field, async () => {
        const f = fixture();

        await assert.rejects(
            f.create({ [field]: value }),
            /Invalid/
        );

        assert.equal(f.queries.length, 0);
        assert.equal(f.state.jobs.length, 0);
    });
}

await test("Missing contract rejected", async () => {
    const f = fixture();
    f.state.contracts = [];

    await assert.rejects(
        f.create(),
        /contract not found/
    );

    assert.equal(f.state.jobs.length, 0);
});

await test("Wrong selected journal rejected", async () => {
    const f = fixture();

    await assert.rejects(
        f.create({ journalId: 8 }),
        /does not match contract/
    );

    assert.equal(f.state.jobs.length, 0);
});

await test("Wrong AR submission rejected", async () => {
    const f = fixture();

    await assert.rejects(
        f.create({ submissionId: 21 }),
        /does not match contract/
    );

    assert.equal(f.state.jobs.length, 0);
});

await test("Contract locked before job creation", async () => {
    const f = fixture();

    await f.create();

    assert.match(
        f.queries[0].sql,
        /FROM author_reviewer_contracts.*FOR UPDATE/
    );

    assert.match(
        f.queries[1].sql,
        /FROM publication_jobs.*FOR UPDATE/
    );
});

await test("Queued job acquires worker lease", async () => {
    const f = fixture();
    await f.seed();

    const result = await f.repository.acquireLock(1);

    assert.equal(result.acquired, true);
    assert.equal(result.recoveryRequired, false);
    assert.equal(result.previousStatus, "queued");
    assert.equal(result.job.status, "running");
    assert.equal(result.job.attempt_count, 1);
    assert.equal(result.job.lock_token, result.token);
    assert.equal(
        result.job.lock_expires_at,
        f.state.now + 300
    );

    assert.match(result.token, /^[a-f0-9-]{36}$/);
    assert.equal(f.state.events.length, 2);
    assert.equal(
        f.state.events[1].event_type,
        "lock_acquired"
    );
});

await test("Active worker lease excludes second worker", async () => {
    const f = fixture();
    await f.seed();

    await f.repository.acquireLock(1);
    const before = structuredClone(f.state);

    assert.deepEqual(
        await f.repository.acquireLock(1),
        {
            acquired: false,
            reason: "already_locked"
        }
    );

    assert.deepEqual(f.state, before);
});

await test("Expired lease recovered with new token", async () => {
    const f = fixture();
    await f.seed();

    const first = await f.repository.acquireLock(1, 30);
    f.state.now += 31;

    const second = await f.repository.acquireLock(1);

    assert.equal(second.acquired, true);
    assert.equal(second.recoveryRequired, true);
    assert.equal(second.previousStatus, "running");
    assert.notEqual(second.token, first.token);
    assert.equal(second.job.attempt_count, 2);
});

await test("Retry not due cannot acquire lease", async () => {
    const f = fixture();

    await f.seed({
        status: "retry_pending",
        next_attempt_at: f.state.now + 100
    });

    const before = structuredClone(f.state);

    assert.deepEqual(
        await f.repository.acquireLock(1),
        {
            acquired: false,
            reason: "retry_not_due"
        }
    );

    assert.deepEqual(f.state, before);
});

await test("Due retry requires recovery", async () => {
    const f = fixture();

    await f.seed({
        status: "retry_pending",
        next_attempt_at: f.state.now
    });

    const result = await f.repository.acquireLock(1);

    assert.equal(result.acquired, true);
    assert.equal(result.recoveryRequired, true);
});

await test("Due scheduled publication can be monitored", async () => {
    const f = fixture();

    await f.seed({
        status: "scheduled",
        milestone: "issue_assigned",
        next_attempt_at: f.state.now
    });

    const result = await f.repository.acquireLock(1);

    assert.equal(result.acquired, true);
    assert.equal(result.previousStatus, "scheduled");
    assert.equal(result.job.milestone, "issue_assigned");
});

for (const status of ["blocked", "cancelled"]) {
    await test("Non-executable job protected: " + status, async () => {
        const f = fixture();
        await f.seed({ status });

        const before = structuredClone(f.state);

        assert.deepEqual(
            await f.repository.acquireLock(1),
            {
                acquired: false,
                reason: "status_not_executable"
            }
        );

        assert.deepEqual(f.state, before);
    });
}

for (const overrides of [
    { status: "published", milestone: "publication_verified" },
    { status: "settled", milestone: "settlement_completed" },
    { status: "running", milestone: "publication_verified" },
    { status: "queued", milestone: "settlement_completed" }
]) {
    await test(
        "Confirmed state protected: " +
        overrides.status + "/" + overrides.milestone,
        async () => {
            const f = fixture();
            await f.seed(overrides);

            const before = structuredClone(f.state);

            assert.deepEqual(
                await f.repository.acquireLock(1),
                {
                    acquired: false,
                    reason: "publication_already_confirmed"
                }
            );

            assert.deepEqual(f.state, before);
        }
    );
}

for (const seconds of [29, 3601, 30.5]) {
    await test("Invalid lease duration rejected: " + seconds, async () => {
        const f = fixture();

        await assert.rejects(
            f.repository.acquireLock(1, seconds),
            /Invalid publication lock duration/
        );

        assert.equal(f.queries.length, 0);
    });
}

await test("Missing job cannot acquire lease", async () => {
    const f = fixture();

    await assert.rejects(
        f.repository.acquireLock(1),
        /Publication job not found/
    );
});

await test("Owned lease can be renewed", async () => {
    const f = fixture();
    await f.seed();

    const result = await f.repository.acquireLock(1, 30);

    f.state.now += 10;

    assert.equal(
        await f.repository.renewLock(1, result.token, 600),
        true
    );

    assert.equal(
        f.state.jobs[0].lock_expires_at,
        f.state.now + 600
    );

    assert.equal(f.state.jobs[0].attempt_count, 1);
});

await test("Wrong token cannot renew lease", async () => {
    const f = fixture();
    await f.seed();

    await f.repository.acquireLock(1);

    const before = structuredClone(f.state);

    assert.equal(
        await f.repository.renewLock(1, "wrong-token"),
        false
    );

    assert.deepEqual(f.state, before);
});

await test("Expired lease cannot be renewed", async () => {
    const f = fixture();
    await f.seed();

    const result = await f.repository.acquireLock(1, 30);
    f.state.now += 30;

    assert.equal(
        await f.repository.renewLock(1, result.token),
        false
    );
});

await test("Previous worker cannot renew recovered lease", async () => {
    const f = fixture();
    await f.seed();

    const first = await f.repository.acquireLock(1, 30);
    f.state.now += 31;

    const second = await f.repository.acquireLock(1);

    assert.equal(
        await f.repository.renewLock(1, first.token),
        false
    );

    assert.equal(
        await f.repository.renewLock(1, second.token),
        true
    );
});

await test("Invalid renewal duration rejected", async () => {
    const f = fixture();

    await assert.rejects(
        f.repository.renewLock(1, "token", 29),
        /Invalid publication lock duration/
    );

    assert.equal(f.queries.length, 0);
});

console.log(
    "ALL " + passed +
    " PUBLICATION JOB AND LEASE TESTS PASSED"
);
