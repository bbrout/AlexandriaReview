import assert from "node:assert/strict";
import { fixture } from "./repository-fixture.mjs";

let passed = 0;

async function test(name, operation) {
    await operation();
    passed++;
    console.log("PASS: " + name);
}

const milestones = [
    ["submission_created", {
        remote_submission_id: "101",
        remote_publication_id: "201"
    }],
    ["metadata_uploaded", {}],
    ["submission_file_uploaded", {
        remote_submission_file_id: "301"
    }],
    ["submission_submitted", {}],
    ["production_ready", {}],
    ["galley_created", {
        remote_galley_id: "401"
    }],
    ["galley_attached", {
        remote_galley_file_id: "501"
    }],
    ["galley_verified", {}],
    ["issue_assigned", {
        remote_issue_id: "601"
    }]
];

async function running() {
    const f = fixture({ security: true });

    await f.create();

    const lock = await f.repository.acquireLock(1);

    return {
        ...f,
        token: lock.token,

        async advance(index, fields = milestones[index][1]) {
            return f.repository.recordMilestone(
                1,
                lock.token,
                milestones[index][0],
                fields,
                { verified: true }
            );
        },

        async through(index) {
            for (let i = 0; i <= index; i++) {
                await this.advance(i);
            }
        }
    };
}

async function unchanged(f, operation, pattern) {
    const before = structuredClone(f.state);

    await assert.rejects(operation, pattern);

    assert.deepEqual(f.state, before);
}

for (let i = 0; i < milestones.length; i++) {
    const [milestone, fields] = milestones[i];

    await test("Sequential milestone: " + milestone, async () => {
        const f = await running();

        await f.through(i - 1);

        const previous = f.state.jobs[0].milestone;
        const count = f.state.events.length;

        const result = await f.advance(i);

        assert.equal(result.advanced, true);
        assert.equal(result.job.milestone, milestone);
        assert.equal(result.job.status, "running");
        assert.equal(result.job.lock_token, f.token);

        for (const [field, value] of Object.entries(fields)) {
            assert.equal(result.job[field], value);
        }

        assert.equal(f.state.events.length, count + 1);

        const event = f.state.events.at(-1);

        assert.equal(event.event_type, "milestone_completed");
        assert.equal(event.milestone, milestone);
        assert.equal(event.event_data.previousMilestone, previous);
        assert.deepEqual(event.event_data.identifiers, fields);
        assert.deepEqual(event.event_data.evidence, {
            verified: true
        });
    });
}

await test("Complete ordinary milestone sequence", async () => {
    const f = await running();

    await f.through(8);

    const job = f.state.jobs[0];

    assert.equal(job.milestone, "issue_assigned");
    assert.equal(job.status, "running");

    for (const [, fields] of milestones) {
        for (const [field, value] of Object.entries(fields)) {
            assert.equal(job[field], value);
        }
    }

    assert.equal(f.state.events.length, 11);
});

for (let i = 0; i < milestones.length; i++) {
    await test(
        "Identical milestone retry: " + milestones[i][0],
        async () => {
            const f = await running();

            await f.through(i);

            const before = structuredClone(f.state);
            const result = await f.advance(i);

            assert.equal(result.advanced, false);
            assert.deepEqual(f.state, before);
        }
    );
}

await test("Missing clearance prevents milestone advancement", async () => {
    const f = await running();

    f.state.clearances = [];

    await unchanged(
        f,
        () => f.advance(0),
        /security_clearance_missing/
    );
});

await test("Unapproved correction prevents milestone advancement", async () => {
    const f = await running();

    f.state.clearances[0].status = "reviewer_approval_required";

    await unchanged(
        f,
        () => f.advance(0),
        /publication_security_not_cleared/
    );
});

await test("Skipping a milestone rejected", async () => {
    const f = await running();

    await unchanged(
        f,
        () => f.advance(1),
        /Invalid publication milestone transition/
    );
});

await test("Milestone regression rejected", async () => {
    const f = await running();

    await f.through(2);

    await unchanged(
        f,
        () => f.advance(0),
        /Invalid publication milestone transition/
    );
});

for (const milestone of [
    "package_prepared",
    "publication_verified",
    "settlement_completed",
    "unknown_milestone"
]) {
    await test("Ordinary transition prohibited: " + milestone, async () => {
        const f = await running();

        await unchanged(
            f,
            () => f.repository.recordMilestone(
                1, f.token, milestone
            ),
            /Invalid ordinary publication milestone/
        );
    });
}

await test("Missing remote identifier rejected", async () => {
    const f = await running();

    await unchanged(
        f,
        () => f.advance(0, {
            remote_submission_id: "101"
        }),
        /Required publication identifier missing/
    );
});

await test("Unexpected remote identifier rejected", async () => {
    const f = await running();

    await unchanged(
        f,
        () => f.advance(0, {
            ...milestones[0][1],
            remote_issue_id: "601"
        }),
        /Unexpected publication milestone field/
    );
});

for (const value of [101, "", "   ", "x".repeat(129)]) {
    await test("Invalid remote identifier rejected", async () => {
        const f = await running();

        await unchanged(
            f,
            () => f.advance(0, {
                ...milestones[0][1],
                remote_submission_id: value
            }),
            /Invalid remote identifier/
        );
    });
}

await test("Conflicting remote identifier rejected", async () => {
    const f = await running();

    await f.advance(0);

    await unchanged(
        f,
        () => f.advance(0, {
            ...milestones[0][1],
            remote_submission_id: "999"
        }),
        /Conflicting remote identifier/
    );
});

await test("Incomplete persisted milestone rejected", async () => {
    const f = await running();

    await f.advance(0);
    f.state.jobs[0].remote_publication_id = null;

    await unchanged(
        f,
        () => f.advance(0),
        /Incomplete persisted milestone/
    );
});

await test("Unknown persisted milestone rejected", async () => {
    const f = await running();

    f.state.jobs[0].milestone = "corrupted";

    await unchanged(
        f,
        () => f.advance(0),
        /Unknown persisted publication milestone/
    );
});

await test("Wrong worker cannot advance milestone", async () => {
    const f = await running();

    await unchanged(
        f,
        () => f.repository.recordMilestone(
            1, "wrong-token",
            milestones[0][0],
            milestones[0][1]
        ),
        /lock lost or expired/
    );
});

await test("Expired worker cannot advance milestone", async () => {
    const f = await running();

    f.state.now += 300;

    await unchanged(
        f,
        () => f.advance(0),
        /lock lost or expired/
    );
});

await test("Recovered worker fences previous worker", async () => {
    const f = await running();

    await f.advance(0);

    f.state.now += 301;

    const recovered = await f.repository.acquireLock(1);

    assert.equal(recovered.recoveryRequired, true);

    await unchanged(
        f,
        () => f.advance(1),
        /lock lost or expired/
    );

    const result = await f.repository.recordMilestone(
        1, recovered.token, "metadata_uploaded"
    );

    assert.equal(result.advanced, true);
    assert.equal(result.job.remote_submission_id, "101");
});

await test("Retry suspension preserves publication progress", async () => {
    const f = await running();

    await f.through(5);

    const result = await f.repository.suspendJob(
        1, f.token, {
            status: "retry_pending",
            errorCode: "remote_unavailable",
            errorMessage: "Journal temporarily unavailable",
            retrySeconds: 60
        }
    );

    assert.equal(result.status, "retry_pending");
    assert.equal(result.milestone, "galley_created");
    assert.equal(result.remote_galley_id, "401");
    assert.equal(result.lock_token, null);
    assert.equal(result.lock_expires_at, null);
    assert.equal(result.next_attempt_at, f.state.now + 60);

    assert.equal(
        f.state.events.at(-1).event_type,
        "retry_scheduled"
    );
});

await test("Suspended job resumes from preserved milestone", async () => {
    const f = await running();

    await f.through(5);

    await f.repository.suspendJob(
        1, f.token, {
            status: "retry_pending",
            errorCode: "remote_timeout",
            errorMessage: "Journal timeout",
            retrySeconds: 60
        }
    );

    assert.equal(
        (await f.repository.acquireLock(1)).reason,
        "retry_not_due"
    );

    f.state.now += 60;

    const recovered = await f.repository.acquireLock(1);

    assert.equal(recovered.acquired, true);
    assert.equal(recovered.recoveryRequired, true);
    assert.equal(recovered.job.milestone, "galley_created");

    const result = await f.repository.recordMilestone(
        1,
        recovered.token,
        "galley_attached",
        milestones[6][1]
    );

    assert.equal(result.job.remote_galley_id, "401");
    assert.equal(result.job.remote_galley_file_id, "501");
});

await test("Blocked job has no automatic retry", async () => {
    const f = await running();

    const result = await f.repository.suspendJob(
        1, f.token, {
            status: "blocked",
            errorCode: "identity_conflict",
            errorMessage: "Remote identity conflict"
        }
    );

    assert.equal(result.status, "blocked");
    assert.equal(result.next_attempt_at, null);
    assert.equal(result.lock_token, null);
    assert.equal(result.lock_expires_at, null);

    assert.equal(
        f.state.events.at(-1).event_type,
        "job_blocked"
    );

    assert.equal(
        (await f.repository.acquireLock(1)).reason,
        "status_not_executable"
    );
});

await test("Periodic publication scheduled after issue assignment", async () => {
    const f = await running();

    await f.through(8);

    const result = await f.repository.suspendJob(
        1, f.token, {
            status: "scheduled",
            retrySeconds: 3600
        }
    );

    assert.equal(result.status, "scheduled");
    assert.equal(result.milestone, "issue_assigned");
    assert.equal(result.remote_issue_id, "601");
    assert.equal(result.last_error_code, null);
    assert.equal(result.last_error_message, null);
    assert.equal(result.lock_token, null);
    assert.equal(result.next_attempt_at, f.state.now + 3600);

    assert.equal(
        f.state.events.at(-1).event_type,
        "awaiting_publication"
    );
});

await test("Premature scheduling rejected", async () => {
    const f = await running();

    await unchanged(
        f,
        () => f.repository.suspendJob(
            1, f.token, {
                status: "scheduled",
                retrySeconds: 3600
            }
        ),
        /cannot be scheduled before issue assignment/
    );
});

for (const [name, options, pattern] of [
    [
        "Invalid suspension status",
        { status: "published" },
        /Invalid publication suspension status/
    ],
    [
        "Blocked job with automatic retry",
        { status: "blocked", retrySeconds: 60 },
        /Blocked jobs cannot have automatic retries/
    ],
    [
        "Retry interval too short",
        { status: "retry_pending", retrySeconds: 29 },
        /Invalid publication retry interval/
    ],
    [
        "Retry interval too long",
        { status: "retry_pending", retrySeconds: 604801 },
        /Invalid publication retry interval/
    ],
    [
        "Missing failure details",
        { status: "retry_pending", retrySeconds: 60 },
        /Publication failure details required/
    ],
    [
        "Invalid error code",
        {
            status: "blocked",
            errorCode: "invalid code",
            errorMessage: "Failure"
        },
        /Invalid publication error code/
    ],
    [
        "Oversized error message",
        {
            status: "blocked",
            errorCode: "failure",
            errorMessage: "x".repeat(2001)
        },
        /Invalid publication error message/
    ],
    [
        "Scheduled publication marked as failure",
        {
            status: "scheduled",
            retrySeconds: 60,
            errorCode: "failure"
        },
        /Scheduled publication is not a failure/
    ]
]) {
    await test(name, async () => {
        const f = await running();

        await unchanged(
            f,
            () => f.repository.suspendJob(
                1, f.token, options
            ),
            pattern
        );
    });
}

await test("Stale worker cannot suspend job", async () => {
    const f = await running();

    await unchanged(
        f,
        () => f.repository.suspendJob(
            1, "wrong-token", {
                status: "blocked",
                errorCode: "failure",
                errorMessage: "Failure"
            }
        ),
        /lock lost or expired/
    );
});

console.log(
    "ALL " + passed +
    " PUBLICATION MILESTONE AND SUSPENSION TESTS PASSED"
);
