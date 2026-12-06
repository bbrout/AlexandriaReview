import assert from "node:assert/strict";
import { fixture } from "./repository-fixture.mjs";

let passed = 0;

async function test(name, operation) {
    await operation();
    passed++;
    console.log("PASS: " + name);
}

async function ready() {
    const f = fixture({ security: true });

    await f.seed({
        milestone: "issue_assigned",
        remote_submission_id: "101",
        remote_publication_id: "201",
        remote_submission_file_id: "301",
        remote_galley_id: "401",
        remote_galley_file_id: "501",
        remote_issue_id: "601"
    });

    const lock = await f.repository.acquireLock(1);

    const evidence = {
        submissionId: "101",
        publicationId: "201",
        galleyId: "401",
        issueId: "601",
        sha256: f.input.packageSha256,
        bytes: f.input.packageBytes,
        published: true,
        publishedAt: "2025-01-01T12:00:00Z",
        publicationUrl:
            "https://journal.example.org/article/view/101/version/201",

        publicProof: {
            verified: true,
            published: true,
            publicationUrl:
                "https://journal.example.org/article/view/101/version/201",
            downloadUrl:
                "https://journal.example.org/article/download/101/version/201/401",
            sha256: f.input.packageSha256,
            bytes: f.input.packageBytes
        }
    };

    return {
        ...f,
        token: lock.token,
        evidence,

        async confirm(overrides = {}) {
            return f.repository.confirmPublication(
                1,
                lock.token,
                { ...evidence, ...overrides }
            );
        }
    };
}

async function published() {
    const f = await ready();
    await f.confirm();
    return f;
}

async function financiallyCompleted() {
    const f = await published();

    Object.assign(f.state.contracts[0], {
        contract_status: "fulfilled",
        settlement_status: "complete",
        escrow_locked: 0,
        fulfilled_at: f.state.now
    });

    f.state.obligations.push({
        id: 10,
        contract_id: 6,
        journal_id: 7,
        status: "settled",
        settled_at: f.state.now
    });

    return f;
}

async function unchanged(f, operation, pattern) {
    const before = structuredClone(f.state);

    await assert.rejects(operation, pattern);

    assert.deepEqual(f.state, before);
}

await test("Valid publication confirmation committed", async () => {
    const f = await ready();

    const result = await f.confirm();

    assert.equal(result.confirmed, true);
    assert.equal(result.advanced, true);
    assert.equal(result.job.status, "published");
    assert.equal(result.job.milestone, "publication_verified");
    assert.equal(result.job.lock_token, null);
    assert.equal(result.job.lock_expires_at, null);
    assert.equal(result.job.next_attempt_at, null);
    assert.equal(result.job.last_error_code, null);
    assert.equal(result.job.last_error_message, null);

    assert.equal(
        result.job.remote_publication_url,
        f.evidence.publicationUrl
    );

    assert.equal(
        result.job.remote_published_at,
        "2025-01-01 12:00:00"
    );

    assert.ok(result.job.publication_verified_at);

    const event = f.state.events.at(-1);

    assert.equal(event.event_type, "publication_confirmed");
    assert.equal(event.milestone, "publication_verified");
    assert.equal(event.event_data.sha256, f.evidence.sha256);
    assert.equal(event.event_data.bytes, f.evidence.bytes);

    assert.equal(event.event_data.publicProofVersion, 1);

    assert.deepEqual(
        event.event_data.publicProof,
        f.evidence.publicProof
    );
});

for (const [name, mutate, pattern] of [
    [
        "Missing public proof",
        evidence => delete evidence.publicProof,
        /public_proof_not_verified/
    ],
    [
        "Null public proof",
        evidence => evidence.publicProof = null,
        /public_proof_not_verified/
    ],
    [
        "Unverified public proof",
        evidence => evidence.publicProof.verified = false,
        /public_proof_not_verified/
    ],
    [
        "Unpublished public proof",
        evidence => evidence.publicProof.published = false,
        /public_proof_not_verified/
    ],
    [
        "Wrong public checksum",
        evidence => evidence.publicProof.sha256 =
            "0".repeat(64),
        /public_proof_checksum_mismatch/
    ],
    [
        "Wrong public size",
        evidence => evidence.publicProof.bytes += 1,
        /public_proof_size_mismatch/
    ],
    [
        "Wrong public origin",
        evidence => evidence.publicProof.downloadUrl =
            "https://incorrect.example.org/article/download/101/version/201/401",
        /public_proof_origin_mismatch/
    ],
    [
        "Wrong public galley",
        evidence => evidence.publicProof.downloadUrl =
            "https://journal.example.org/article/download/101/version/201/999",
        /public_proof_download_identity_mismatch/
    ]
]) {
    await test(name + " prevents confirmation", async () => {
        const f = await ready();

        const evidence = structuredClone(f.evidence);

        mutate(evidence);

        await unchanged(
            f,
            () => f.repository.confirmPublication(
                1, f.token, evidence
            ),
            pattern
        );
    });
}

await test("Publication confirmation cannot be replayed by stale worker", async () => {
    const f = await published();

    await unchanged(
        f,
        () => f.confirm(),
        /lock lost or expired/
    );
});

await test("Confirmed publication cannot return to running", async () => {
    const f = await published();
    const before = structuredClone(f.state);

    assert.deepEqual(
        await f.repository.acquireLock(1),
        {
            acquired: false,
            reason: "publication_already_confirmed"
        }
    );

    assert.deepEqual(f.state, before);
});

await test("Confirmation recoverable by durable job lookup", async () => {
    const f = await published();

    const job = await f.repository.getJobByContract(6);

    assert.equal(job.status, "published");
    assert.equal(job.milestone, "publication_verified");
    assert.ok(job.publication_verified_at);
});

for (const [name, overrides, pattern] of [
    [
        "Unpublished article rejected",
        { published: false },
        /Remote publication is not confirmed/
    ],
    [
        "Invalid publication date rejected",
        { publishedAt: "invalid" },
        /Invalid remote publication date/
    ],
    [
        "Future publication date rejected",
        { publishedAt: "2999-01-01T00:00:00Z" },
        /publication date is in the future/
    ],
    [
        "Insecure publication URL rejected",
        { publicationUrl: "http://journal.example.org/article" },
        /Invalid publication URL security/
    ],
    [
        "Credential-bearing publication URL rejected",
        {
            publicationUrl:
                "https://user:password@journal.example.org/article"
        },
        /Invalid publication URL security/
    ],
    [
        "Malformed publication URL rejected",
        { publicationUrl: "not-a-url" },
        /Invalid URL/
    ],
    [
        "Oversized publication URL rejected",
        {
            publicationUrl:
                "https://journal.example.org/" + "x".repeat(2048)
        },
        /Invalid publication URL/
    ],
    [
        "Malformed package checksum rejected",
        { sha256: "invalid" },
        /Invalid publication package evidence/
    ],
    [
        "Zero package size rejected",
        { bytes: 0 },
        /Invalid publication package evidence/
    ],
    [
        "Fractional package size rejected",
        { bytes: 120000.5 },
        /Invalid publication package evidence/
    ],
    [
        "Incorrect package checksum rejected",
        { sha256: "cd".repeat(32) },
        /published_candidate_checksum_mismatch/
    ],
    [
        "Incorrect package size rejected",
        { bytes: 120001 },
        /published_candidate_size_mismatch/
    ]
]) {
    await test(name, async () => {
        const f = await ready();

        await unchanged(
            f,
            () => f.confirm(overrides),
            pattern
        );
    });
}

for (const field of [
    "submissionId",
    "publicationId",
    "galleyId",
    "issueId"
]) {
    await test("Incorrect remote identity rejected: " + field, async () => {
        const f = await ready();

        await unchanged(
            f,
            () => f.confirm({ [field]: "999" }),
            /Publication evidence mismatch/
        );
    });
}

await test("Missing security clearance prevents confirmation", async () => {
    const f = await ready();

    f.state.clearances = [];

    await unchanged(
        f,
        () => f.confirm(),
        /security_clearance_missing/
    );
});

await test("Blocked security clearance prevents confirmation", async () => {
    const f = await ready();

    f.state.clearances[0].status = "blocked";

    await unchanged(
        f,
        () => f.confirm(),
        /publication_security_not_cleared/
    );
});

await test("Premature publication confirmation rejected", async () => {
    const f = await ready();

    f.state.jobs[0].milestone = "galley_verified";

    await unchanged(
        f,
        () => f.confirm(),
        /verification attempted out of sequence/
    );
});

await test("Expired worker cannot confirm publication", async () => {
    const f = await ready();
    f.state.now += 300;

    await unchanged(
        f,
        () => f.confirm(),
        /lock lost or expired/
    );
});

await test("Wrong worker cannot confirm publication", async () => {
    const f = await ready();

    await unchanged(
        f,
        () => f.repository.confirmPublication(
            1, "wrong-token", f.evidence
        ),
        /lock lost or expired/
    );
});

await test("Committed settlement completes publication job", async () => {
    const f = await financiallyCompleted();

    const result =
        await f.repository.recordSettlementCompletion(6);

    assert.equal(result.completed, true);
    assert.equal(result.advanced, true);
    assert.equal(result.job.status, "settled");
    assert.equal(result.job.milestone, "settlement_completed");
    assert.ok(result.job.settlement_completed_at);

    const event = f.state.events.at(-1);

    assert.equal(event.event_type, "settlement_completed");
    assert.equal(event.milestone, "settlement_completed");

    assert.deepEqual(event.event_data, {
        contractId: "6",
        obligationId: "10"
    });
});

await test("Repeated settlement completion is idempotent", async () => {
    const f = await financiallyCompleted();

    await f.repository.recordSettlementCompletion(6);

    const before = structuredClone(f.state);

    const result =
        await f.repository.recordSettlementCompletion(6);

    assert.equal(result.completed, true);
    assert.equal(result.advanced, false);

    assert.deepEqual(f.state, before);
});

await test("Published article alone cannot complete settlement", async () => {
    const f = await published();

    await unchanged(
        f,
        () => f.repository.recordSettlementCompletion(6),
        /Contract settlement not completed/
    );
});

for (const [field, value] of [
    ["contract_status", "active"],
    ["settlement_status", "not_started"],
    ["escrow_locked", 1],
    ["fulfilled_at", null]
]) {
    await test("Incomplete contract rejected: " + field, async () => {
        const f = await financiallyCompleted();

        f.state.contracts[0][field] = value;

        await unchanged(
            f,
            () => f.repository.recordSettlementCompletion(6),
            /Contract settlement not completed/
        );
    });
}

await test("Missing settlement obligation rejected", async () => {
    const f = await financiallyCompleted();

    f.state.obligations = [];

    await unchanged(
        f,
        () => f.repository.recordSettlementCompletion(6),
        /Settlement obligation not completed/
    );
});

for (const [field, value] of [
    ["status", "settling"],
    ["settled_at", null]
]) {
    await test("Incomplete obligation rejected: " + field, async () => {
        const f = await financiallyCompleted();

        f.state.obligations[0][field] = value;

        await unchanged(
            f,
            () => f.repository.recordSettlementCompletion(6),
            /Settlement obligation not completed/
        );
    });
}

for (const [table, field, value] of [
    ["contracts", "selected_journal_id", 8],
    ["contracts", "submission_id", 21],
    ["obligations", "journal_id", 8],
    ["jobs", "journal_id", 8],
    ["jobs", "ar_submission_id", 21]
]) {
    await test(
        "Settlement identity mismatch rejected: " +
        table + "/" + field,
        async () => {
            const f = await financiallyCompleted();

            f.state[table][0][field] = value;

            await unchanged(
                f,
                () => f.repository.recordSettlementCompletion(6),
                /Publication settlement identity mismatch/
            );
        }
    );
}

for (const [field, value] of [
    ["publication_verified_at", null],
    ["remote_published_at", null],
    ["remote_publication_url", null],
    ["lock_token", "unexpected-token"],
    ["lock_expires_at", 1000300]
]) {
    await test("Incomplete confirmation rejected: " + field, async () => {
        const f = await financiallyCompleted();

        f.state.jobs[0][field] = value;

        await unchanged(
            f,
            () => f.repository.recordSettlementCompletion(6),
            /Incomplete publication confirmation/
        );
    });
}

for (const [field, value] of [
    ["status", "running"],
    ["milestone", "issue_assigned"],
    ["settlement_completed_at", 1000000]
]) {
    await test("Invalid completion transition rejected: " + field, async () => {
        const f = await financiallyCompleted();

        f.state.jobs[0][field] = value;

        await unchanged(
            f,
            () => f.repository.recordSettlementCompletion(6),
            /Invalid publication settlement transition/
        );
    });
}

await test("Incomplete persisted completion rejected", async () => {
    const f = await financiallyCompleted();

    await f.repository.recordSettlementCompletion(6);

    f.state.jobs[0].settlement_completed_at = null;

    await unchanged(
        f,
        () => f.repository.recordSettlementCompletion(6),
        /Incomplete persisted settlement completion/
    );
});

await test("Missing contract rejected during completion", async () => {
    const f = await financiallyCompleted();

    f.state.contracts = [];

    await unchanged(
        f,
        () => f.repository.recordSettlementCompletion(6),
        /Settlement contract not found/
    );
});

await test("Missing publication job rejected during completion", async () => {
    const f = await financiallyCompleted();

    f.state.jobs = [];

    await unchanged(
        f,
        () => f.repository.recordSettlementCompletion(6),
        /Publication job not found/
    );
});

for (const id of [0, -1, 1.5, "6"]) {
    await test("Invalid completion contract identifier rejected", async () => {
        const f = fixture();

        await unchanged(
            f,
            () => f.repository.recordSettlementCompletion(id),
            /Invalid settlement contract identifier/
        );

        assert.equal(f.queries.length, 0);
    });
}

await test("Completion preserves financial records", async () => {
    const f = await financiallyCompleted();

    const contracts = structuredClone(f.state.contracts);
    const obligations = structuredClone(f.state.obligations);

    await f.repository.recordSettlementCompletion(6);

    assert.deepEqual(f.state.contracts, contracts);
    assert.deepEqual(f.state.obligations, obligations);
});

await test("Completion locks contract before obligation and job", async () => {
    const f = await financiallyCompleted();

    f.queries.length = 0;

    await f.repository.recordSettlementCompletion(6);

    const locks = f.queries.filter(
        query => query.sql.includes("FOR UPDATE")
    );

    assert.equal(locks.length, 3);

    assert.match(
        locks[0].sql,
        /FROM author_reviewer_contracts/
    );

    assert.match(
        locks[1].sql,
        /FROM settlement_obligations/
    );

    assert.match(
        locks[2].sql,
        /FROM publication_jobs/
    );
});

console.log(
    "ALL " + passed +
    " PUBLICATION CONFIRMATION AND COMPLETION TESTS PASSED"
);
