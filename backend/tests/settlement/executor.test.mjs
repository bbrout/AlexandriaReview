import assert from "node:assert/strict";

import {
    executeSettlementStep
} from "../../lib/settlement/executor.js";

let passed = 0;

function fixture(action = "reserve") {
    const state = {
        action,
        reason: "execution_test_reason",
        contractId: "6",
        obligationId: "1",
        paymentId: "2"
    };

    const authorization = {
        obligationId: "1",
        publicationJobId: "10",
        alreadyAuthorized: false
    };

    const completion = {
        status: "settled",
        contractId: "6",
        obligationId: "1",
        totalPaidWei: "70000000000000000",
        reviewerPaidWei: "60280000000000000",
        journalPaidWei: "8220000000000000",
        arPaidWei: "1500000000000000",
        alreadyCompleted: false
    };

    const calls = [];
    let activeConnection = null;
    let transactions = 0;

    function requireConnection(conn) {
        assert.ok(activeConnection);
        assert.equal(conn, activeConnection);
    }

    const repository = {
        async withTransaction(fn) {
            assert.equal(
                activeConnection,
                null,
                "Nested transaction prohibited"
            );

            transactions++;

            const conn = {
                transaction: transactions
            };

            activeConnection = conn;
            calls.push("begin");

            try {
                const result = await fn(conn);

                calls.push("commit");
                return result;

            } catch (error) {
                calls.push("rollback");
                throw error;

            } finally {
                activeConnection = null;
            }
        },

        async getSettlementExecutionState(
            conn, contractId
        ) {
            requireConnection(conn);
            assert.equal(contractId, "6");
            calls.push("read");
            return { ...state };
        },

        async authorizeSettlement(
            conn, contractId
        ) {
            requireConnection(conn);
            assert.equal(contractId, "6");
            calls.push("authorize");
            return { ...authorization };
        },

        async completeSettlementObligation(
            conn, contractId
        ) {
            requireConnection(conn);
            assert.equal(contractId, "6");
            calls.push("complete");
            return { ...completion };
        }
    };

    function run(contractId = "6") {
        return executeSettlementStep({
            repository,
            contractId
        });
    }

    return {
        state,
        authorization,
        completion,
        repository,
        calls,
        run,
        transactionCount: () => transactions
    };
}

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS: " + name);
}

const readOnlyCalls = [
    "begin", "read", "commit"
];

await test("Blocked state stops execution", async () => {
    const f = fixture("blocked");
    const r = await f.run();

    assert.equal(r.action, "blocked");
    assert.equal(r.reason, f.state.reason);
    assert.equal(r.contractId, "6");
    assert.deepEqual(f.calls, readOnlyCalls);
});

await test("Blocked state without payment supported", async () => {
    const f = fixture("blocked");

    delete f.state.obligationId;
    delete f.state.paymentId;

    const r = await f.run();

    assert.equal(r.obligationId, null);
    assert.equal(r.paymentId, null);
});

await test("Active lease returns wait", async () => {
    const f = fixture("wait");
    const r = await f.run();

    assert.equal(r.action, "wait");
    assert.equal(r.paymentId, "2");
    assert.deepEqual(f.calls, readOnlyCalls);
});

for (const action of ["reserve", "recover"]) {
    await test(
        "Financial branch safely deferred: " + action,
        async () => {
            const f = fixture(action);
            const r = await f.run();

            assert.equal(r.action, "deferred");
            assert.equal(r.nextAction, action);
            assert.equal(r.paymentId, "2");

            assert.equal(
                r.reason,
                "executor_financial_branch_not_installed"
            );

            assert.deepEqual(
                f.calls, readOnlyCalls
            );
        }
    );
}

await test("Verified publication authorizes settlement", async () => {
    const f = fixture("authorize");
    const r = await f.run();

    assert.equal(r.action, "progress");
    assert.equal(r.reason, "settlement_authorized");
    assert.equal(r.obligationId, "1");
    assert.equal(r.publicationJobId, "10");
    assert.equal(r.alreadyAuthorized, false);
});

await test("Authorization uses separate transaction", async () => {
    const f = fixture("authorize");
    await f.run();

    assert.deepEqual(f.calls, [
        "begin", "read", "commit",
        "begin", "authorize", "commit"
    ]);

    assert.equal(f.transactionCount(), 2);
});

await test("Repeated authorization supported", async () => {
    const f = fixture("authorize");
    f.authorization.alreadyAuthorized = true;

    const r = await f.run();

    assert.equal(r.action, "progress");
    assert.equal(r.alreadyAuthorized, true);
});

await test("Publication rejection propagates safely", async () => {
    const f = fixture("authorize");

    f.repository.authorizeSettlement =
        async () => {
            throw new Error(
                "publication_not_verified"
            );
        };

    await assert.rejects(
        f.run(),
        /publication_not_verified/
    );

    assert.equal(
        f.calls.at(-1), "rollback"
    );
});

await test("All recorded payments complete contract", async () => {
    const f = fixture("complete");
    const r = await f.run();

    assert.equal(r.action, "settled");
    assert.equal(r.reason, "settlement_completed");
    assert.equal(r.alreadyCompleted, false);

    assert.equal(
        r.totalPaidWei,
        "70000000000000000"
    );

    assert.equal(
        BigInt(r.reviewerPaidWei) +
        BigInt(r.journalPaidWei) +
        BigInt(r.arPaidWei),
        BigInt(r.totalPaidWei)
    );
});

await test("Completion uses separate transaction", async () => {
    const f = fixture("complete");
    await f.run();

    assert.deepEqual(f.calls, [
        "begin", "read", "commit",
        "begin", "complete", "commit"
    ]);
});

await test("Previously settled contract verified", async () => {
    const f = fixture("verify_completion");
    f.completion.alreadyCompleted = true;

    const r = await f.run();

    assert.equal(r.action, "settled");
    assert.equal(
        r.reason,
        "settlement_already_completed"
    );
    assert.equal(r.alreadyCompleted, true);
});

await test("Concurrent completion supported", async () => {
    const f = fixture("complete");

    // Another worker completes settlement
    // after execution-state retrieval.
    f.completion.alreadyCompleted = true;

    const r = await f.run();

    assert.equal(r.action, "settled");
    assert.equal(r.alreadyCompleted, true);
});

await test("Completion rejection propagates safely", async () => {
    const f = fixture("complete");

    f.repository.completeSettlementObligation =
        async () => {
            throw new Error(
                "completion_payment_not_finalized"
            );
        };

    await assert.rejects(
        f.run(),
        /completion_payment_not_finalized/
    );

    assert.equal(f.calls.at(-1), "rollback");
});

for (const id of [
    "", "0", "-1", "06", "6.0", 6, null
]) {
    await test(
        "Invalid contract ID rejected: " +
            JSON.stringify(id),
        async () => {
            const f = fixture();

            await assert.rejects(
                f.run(id),
                /invalid_contract_id/
            );

            assert.deepEqual(f.calls, []);
        }
    );
}

for (const method of [
    "withTransaction",
    "getSettlementExecutionState",
    "authorizeSettlement",
    "completeSettlementObligation"
]) {
    await test(
        "Missing repository method rejected: " +
            method,
        async () => {
            const f = fixture();

            delete f.repository[method];

            await assert.rejects(
                f.run(),
                /executor_repository_method_missing/
            );

            assert.deepEqual(f.calls, []);
        }
    );
}

await test("Missing execution state rejected", async () => {
    const f = fixture();

    f.repository.getSettlementExecutionState =
        async () => null;

    await assert.rejects(
        f.run(),
        /executor_invalid_execution_state/
    );
});

await test("Wrong execution contract rejected", async () => {
    const f = fixture();
    f.state.contractId = "99";

    await assert.rejects(
        f.run(),
        /executor_invalid_execution_state/
    );
});

await test("Missing execution action rejected", async () => {
    const f = fixture();
    delete f.state.action;

    await assert.rejects(
        f.run(),
        /executor_invalid_execution_state/
    );
});

await test("Unknown execution action rejected", async () => {
    const f = fixture("unknown");

    await assert.rejects(
        f.run(),
        /executor_unknown_execution_action/
    );

    assert.deepEqual(f.calls, readOnlyCalls);
});

for (const [name, mutate] of [
    [
        "wrong obligation",
        f => f.authorization.obligationId = "99"
    ],
    [
        "missing publication job",
        f => delete f.authorization.publicationJobId
    ],
    [
        "invalid authorization flag",
        f => f.authorization.alreadyAuthorized = 1
    ]
]) {
    await test(
        "Invalid authorization rejected: " + name,
        async () => {
            const f = fixture("authorize");
            mutate(f);

            await assert.rejects(
                f.run(),
                /executor_invalid_authorization_result/
            );
        }
    );
}

await test("Null authorization result rejected", async () => {
    const f = fixture("authorize");

    f.repository.authorizeSettlement =
        async () => null;

    await assert.rejects(
        f.run(),
        /executor_invalid_authorization_result/
    );
});

for (const [name, mutate] of [
    [
        "wrong status",
        f => f.completion.status = "settling"
    ],
    [
        "wrong contract",
        f => f.completion.contractId = "99"
    ],
    [
        "wrong obligation",
        f => f.completion.obligationId = "99"
    ],
    [
        "invalid completion flag",
        f => f.completion.alreadyCompleted = 1
    ]
]) {
    await test(
        "Invalid completion rejected: " + name,
        async () => {
            const f = fixture("complete");
            mutate(f);

            await assert.rejects(
                f.run(),
                /executor_invalid_completion_result/
            );
        }
    );
}

await test("Null completion result rejected", async () => {
    const f = fixture("complete");

    f.repository.completeSettlementObligation =
        async () => null;

    await assert.rejects(
        f.run(),
        /executor_invalid_completion_result/
    );
});

await test("Execution-state database failure propagates", async () => {
    const f = fixture();

    f.repository.getSettlementExecutionState =
        async () => {
            throw new Error("database_unavailable");
        };

    await assert.rejects(
        f.run(),
        /database_unavailable/
    );

    assert.equal(f.calls.at(-1), "rollback");
});

await test("Uncertain authorization commit propagates", async () => {
    const f = fixture("authorize");

    const original =
        f.repository.withTransaction.bind(
            f.repository
        );

    f.repository.withTransaction =
        async fn => {
            const r = await original(fn);

            if (f.transactionCount() === 2) {
                const error = new Error(
                    "settlement_commit_outcome_unknown"
                );

                error.code =
                    "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN";

                throw error;
            }

            return r;
        };

    await assert.rejects(
        f.run(),
        {
            code:
                "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
        }
    );

    // Next invocation reads durable state again.
    f.state.action = "reserve";

    const r = await f.run();

    assert.equal(r.action, "deferred");
    assert.equal(r.nextAction, "reserve");
});

await test("Uncertain completion commit recovered on retry", async () => {
    const f = fixture("complete");

    const original =
        f.repository.withTransaction.bind(
            f.repository
        );

    f.repository.withTransaction =
        async fn => {
            const r = await original(fn);

            if (f.transactionCount() === 2) {
                throw new Error(
                    "settlement_commit_outcome_unknown"
                );
            }

            return r;
        };

    await assert.rejects(
        f.run(),
        /settlement_commit_outcome_unknown/
    );

    f.state.action = "verify_completion";
    f.completion.alreadyCompleted = true;

    const r = await f.run();

    assert.equal(r.action, "settled");
    assert.equal(r.alreadyCompleted, true);
});

await test("Repeated invocation reads fresh state", async () => {
    const f = fixture("authorize");

    const first = await f.run();

    assert.equal(first.action, "progress");

    f.state.action = "reserve";

    const second = await f.run();

    assert.equal(second.action, "deferred");
    assert.equal(f.transactionCount(), 3);
});

await test("Sensitive state fields not returned", async () => {
    const f = fixture("recover");

    f.state.token = "private-lease-token";
    f.state.signedTransaction =
        "private-signed-transaction";

    const r = await f.run();
    const serialized = JSON.stringify(r);

    assert.equal(
        serialized.includes("private-lease-token"),
        false
    );

    assert.equal(
        serialized.includes(
            "private-signed-transaction"
        ),
        false
    );
});

for (const action of [
    "blocked",
    "wait",
    "reserve",
    "recover",
    "authorize",
    "complete",
    "verify_completion"
]) {
    await test(
        "Immutable executor result: " + action,
        async () => {
            const f = fixture(action);
            const r = await f.run();

            assert.equal(
                Object.isFrozen(r), true
            );
        }
    );
}

console.log(
    "ALL " + passed +
    " EXECUTOR CONTROL-LAYER TESTS PASSED"
);
