import assert from "node:assert/strict";

import {
    createPublicationRepository
} from "../../lib/publication/repository.js";

let passed = 0;

async function test(name, operation) {
    await operation();
    passed++;
    console.log("PASS: " + name);
}

function fixture(failure = null) {
    const calls = [];
    const error = new Error("simulated_database_failure");

    const connection = {
        async beginTransaction() {
            calls.push("begin");

            if (failure === "begin") {
                throw error;
            }
        },

        async commit() {
            calls.push("commit");

            if (failure === "commit") {
                throw error;
            }
        },

        async rollback() {
            calls.push("rollback");

            if (failure === "rollback") {
                throw error;
            }
        },

        release() {
            calls.push("release");
        },

        destroy() {
            calls.push("destroy");
        }
    };

    const pool = {
        async getConnection() {
            calls.push("connect");

            if (failure === "connect") {
                throw error;
            }

            return connection;
        }
    };

    const repository =
        createPublicationRepository(pool);

    return {
        calls,
        error,
        connection,
        pool,
        repository
    };
}

await test("Repository exports are immutable", async () => {
    const f = fixture();

    assert.equal(
        Object.isFrozen(f.repository),
        true
    );
});

await test("All repository methods exported", async () => {
    const f = fixture();

    const methods = [
        "withTransaction",
        "getJobById",
        "getJobByContract",
        "createJob",
        "acquireLock",
        "renewLock",
        "recordMilestone",
        "suspendJob",
        "confirmPublication",
        "recordSettlementCompletion"
    ];

    for (const method of methods) {
        assert.equal(
            typeof f.repository[method],
            "function"
        );
    }
});

await test("Invalid database pool rejected", async () => {
    assert.throws(
        () => createPublicationRepository({}),
        /requires a database pool/
    );
});

await test("Promise pool wrapper supported", async () => {
    const f = fixture();

    const repository =
        createPublicationRepository({
            promise() {
                return f.pool;
            }
        });

    assert.equal(
        await repository.withTransaction(
            async () => "success"
        ),
        "success"
    );
});

await test("Successful transaction commits", async () => {
    const f = fixture();

    const result =
        await f.repository.withTransaction(
            async connection => {
                assert.equal(
                    connection,
                    f.connection
                );

                f.calls.push("operation");

                return { completed: true };
            }
        );

    assert.deepEqual(
        result,
        { completed: true }
    );

    assert.deepEqual(f.calls, [
        "connect",
        "begin",
        "operation",
        "commit",
        "release"
    ]);
});

await test("Operation failure rolls back", async () => {
    const f = fixture();

    await assert.rejects(
        f.repository.withTransaction(async () => {
            f.calls.push("operation");
            throw f.error;
        }),
        error => error === f.error
    );

    assert.deepEqual(f.calls, [
        "connect",
        "begin",
        "operation",
        "rollback",
        "release"
    ]);
});

await test("Connection failure propagates", async () => {
    const f = fixture("connect");

    await assert.rejects(
        f.repository.withTransaction(async () => {
            assert.fail("Operation must not execute");
        }),
        error => error === f.error
    );

    assert.deepEqual(f.calls, [
        "connect"
    ]);
});

await test("Begin failure discards connection", async () => {
    const f = fixture("begin");

    await assert.rejects(
        f.repository.withTransaction(async () => {
            assert.fail("Operation must not execute");
        }),
        error => error === f.error
    );

    assert.deepEqual(f.calls, [
        "connect",
        "begin",
        "destroy"
    ]);
});

await test("Rollback failure discards connection", async () => {
    const f = fixture("rollback");

    const original = new Error(
        "original_operation_failure"
    );

    const originalConsoleError = console.error;

    try {
        console.error = () => {};

        await assert.rejects(
            f.repository.withTransaction(async () => {
                f.calls.push("operation");
                throw original;
            }),
            error => error === original
        );

    } finally {
        console.error = originalConsoleError;
    }

    assert.deepEqual(f.calls, [
        "connect",
        "begin",
        "operation",
        "rollback",
        "destroy"
    ]);
});

await test("Commit failure reported as uncertain", async () => {
    const f = fixture("commit");

    await assert.rejects(
        f.repository.withTransaction(async () => {
            f.calls.push("operation");
            return "result";
        }),
        error => {
            assert.equal(
                error.code,
                "PUBLICATION_COMMIT_OUTCOME_UNKNOWN"
            );

            assert.equal(
                error.message,
                "publication_commit_outcome_unknown"
            );

            assert.equal(error.cause, f.error);

            return true;
        }
    );

    assert.deepEqual(f.calls, [
        "connect",
        "begin",
        "operation",
        "commit",
        "destroy"
    ]);
});

await test("Uncertain commit never returns success", async () => {
    const f = fixture("commit");

    let returned = false;

    try {
        await f.repository.withTransaction(
            async () => ({ completed: true })
        );

        returned = true;

    } catch (error) {
        assert.equal(
            error.code,
            "PUBLICATION_COMMIT_OUTCOME_UNKNOWN"
        );
    }

    assert.equal(returned, false);
});

await test("Uncertain commit never repeats operation", async () => {
    const f = fixture("commit");

    let executions = 0;

    await assert.rejects(
        f.repository.withTransaction(async () => {
            executions++;
        }),
        {
            code: "PUBLICATION_COMMIT_OUTCOME_UNKNOWN"
        }
    );

    assert.equal(executions, 1);

    assert.equal(
        f.calls.includes("rollback"),
        false
    );

    assert.equal(
        f.calls.includes("release"),
        false
    );
});

console.log(
    "ALL " + passed +
    " PUBLICATION TRANSACTION TESTS PASSED"
);
