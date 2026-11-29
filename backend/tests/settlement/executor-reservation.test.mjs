import assert from "node:assert/strict";

import {
    executeSettlementStep
} from "../../lib/settlement/executor.js";

const signer = "0x" + "66".repeat(20);
const token = "12345678-1234-1234-1234-123456789abc";

let passed = 0;

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS: " + name);
}

function fixture(action = "reserve") {
    const calls = [];

    let active = null;
    let latest = 6;
    let pending = 6;

    const state = {
        action,
        reason: "execution_test",
        contractId: "6",
        obligationId: "1",
        paymentId: "2",
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6"
    };

    const reservation = {
        contractId: "6",
        obligationId: "1",
        paymentId: "2",
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6",
        token,
        recoveryRequired: action === "recover"
    };

    const response = {
        action: "reserved",
        reason: "execution_payment_reserved",
        reservation
    };

    const provider = {
        async getNetwork() {
            assert.equal(active, null);
            calls.push("network");

            return { chainId: 11155111n };
        },

        async getTransactionCount(address, tag) {
            assert.equal(active, null);
            assert.equal(address, signer);

            calls.push(tag);

            if (tag === "latest") return latest;
            if (tag === "pending") return pending;

            throw new Error("Unexpected nonce tag");
        }
    };

    const financial = {
        provider,
        signerAddress: signer,
        chainId: "11155111",
        leaseSeconds: 300
    };

    const repository = {
        async withTransaction(fn) {
            assert.equal(active, null);

            const conn = {};
            active = conn;
            calls.push("begin");

            try {
                const r = await fn(conn);
                calls.push("commit");
                return r;
            } catch (error) {
                calls.push("rollback");
                throw error;
            } finally {
                active = null;
            }
        },

        async getSettlementExecutionState(conn, id) {
            assert.equal(conn, active);
            assert.equal(id, "6");

            calls.push("read");

            return { ...state };
        },

        async reserveExecutionPayment(conn, input) {
            assert.equal(conn, active);

            calls.push("reserve");

            assert.deepEqual(input, {
                contractId: "6",
                obligationId: state.obligationId,
                paymentId: state.paymentId,
                chainId: state.chainId,
                signerAddress: signer,
                nonce: action === "recover"
                    ? state.nonce
                    : String(latest),
                leaseSeconds: financial.leaseSeconds,
                expectedAction: state.action
            });

            return structuredClone(response);
        },

        async authorizeSettlement() {
            throw new Error("Unexpected authorization");
        },

        async completeSettlementObligation() {
            throw new Error("Unexpected completion");
        }
    };

    function run() {
        return executeSettlementStep({
            repository,
            contractId: "6",
            financial
        });
    }

    return {
        state,
        reservation,
        response,
        provider,
        financial,
        repository,
        calls,
        run,
        setNonces(a, b) {
            latest = a;
            pending = b;
        }
    };
}

function assertNoReservation(f) {
    assert.equal(
        f.calls.includes("reserve"),
        false
    );
}

await test("New payment reserves matching network nonce", async () => {
    const f = fixture();
    const r = await f.run();

    assert.equal(r.action, "progress");
    assert.equal(r.reason, "executor_payment_reserved");
    assert.equal(r.paymentId, "2");
    assert.equal(r.nonce, "6");
    assert.equal(r.recoveryRequired, false);
});

await test("Blockchain reads occur outside database transactions", async () => {
    const f = fixture();
    await f.run();

    assert.deepEqual(f.calls, [
        "begin", "read", "commit",
        "network", "latest", "pending",
        "begin", "reserve", "commit"
    ]);
});

await test("Recovery preserves original reserved nonce", async () => {
    const f = fixture("recover");

    f.setNonces(20, 21);

    const r = await f.run();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_reservation_recovered"
    );

    assert.equal(r.nonce, "6");
    assert.equal(r.recoveryRequired, true);

    assert.deepEqual(f.calls, [
        "begin", "read", "commit",
        "network",
        "begin", "reserve", "commit"
    ]);
});

await test("Recovery supports nonce zero", async () => {
    const f = fixture("recover");

    f.state.nonce = "0";
    f.reservation.nonce = "0";

    const r = await f.run();

    assert.equal(r.nonce, "0");
});

await test("New reservation supports nonce zero", async () => {
    const f = fixture();

    f.setNonces(0, 0);
    f.reservation.nonce = "0";

    const r = await f.run();

    assert.equal(r.nonce, "0");
});

await test("Unresolved pending nonce prevents reservation", async () => {
    const f = fixture();

    f.setNonces(6, 7);

    const r = await f.run();

    assert.equal(r.action, "wait");

    assert.equal(
        r.reason,
        "executor_signer_nonce_unresolved"
    );

    assertNoReservation(f);
});

await test("Inconsistent lower pending nonce prevents reservation", async () => {
    const f = fixture();

    f.setNonces(7, 6);

    const r = await f.run();

    assert.equal(r.action, "wait");
    assertNoReservation(f);
});

for (const [name, latest, pending] of [
    ["negative latest", -1, 6],
    ["negative pending", 6, -1],
    ["fractional latest", 6.5, 6],
    ["string nonce", "6", 6],
    ["unsafe integer", Number.MAX_SAFE_INTEGER + 1, 6],
    ["missing pending", 6, undefined],
    ["nonfinite nonce", Infinity, Infinity]
]) {
    await test("Invalid network nonce rejected: " + name, async () => {
        const f = fixture();

        f.setNonces(latest, pending);

        await assert.rejects(
            f.run(),
            /executor_invalid_network_nonce/
        );

        assertNoReservation(f);
    });
}

await test("Wrong configured chain rejected", async () => {
    const f = fixture();

    f.financial.chainId = "1";

    await assert.rejects(
        f.run(),
        /executor_chain_mismatch/
    );

    assertNoReservation(f);
    assert.equal(f.calls.includes("network"), false);
});

await test("Wrong provider network rejected", async () => {
    const f = fixture();

    f.provider.getNetwork =
        async () => ({ chainId: 1n });

    await assert.rejects(
        f.run(),
        /executor_network_chain_mismatch/
    );

    assertNoReservation(f);
});

await test("Malformed provider network rejected", async () => {
    const f = fixture();

    f.provider.getNetwork =
        async () => ({ chainId: "11155111" });

    await assert.rejects(
        f.run(),
        /executor_network_chain_mismatch/
    );

    assertNoReservation(f);
});

await test("Missing provider method rejected", async () => {
    const f = fixture();

    delete f.provider.getTransactionCount;

    await assert.rejects(
        f.run(),
        /executor_invalid_provider/
    );

    assertNoReservation(f);
});

await test("Missing guarded repository method rejected", async () => {
    const f = fixture();

    delete f.repository.reserveExecutionPayment;

    await assert.rejects(
        f.run(),
        /executor_guarded_reservation_missing/
    );

    assertNoReservation(f);
});

await test("Malformed signer address rejected", async () => {
    const f = fixture();

    f.financial.signerAddress = "invalid-address";

    await assert.rejects(f.run());

    assertNoReservation(f);
});

await test("Recovery signer mismatch rejected", async () => {
    const f = fixture("recover");

    f.state.signerAddress =
        "0x" + "77".repeat(20);

    await assert.rejects(
        f.run(),
        /executor_recovery_identity_mismatch/
    );

    assertNoReservation(f);
});

for (const nonce of ["-1", "06", "6.5", 6, null]) {
    await test(
        "Invalid recovery nonce rejected: " +
            JSON.stringify(nonce),
        async () => {
            const f = fixture("recover");

            f.state.nonce = nonce;

            await assert.rejects(
                f.run(),
                /executor_recovery_identity_mismatch/
            );

            assertNoReservation(f);
        }
    );
}

for (const seconds of [29, 3601, 30.5, "300"]) {
    await test(
        "Invalid lease duration rejected: " +
            JSON.stringify(seconds),
        async () => {
            const f = fixture();

            f.financial.leaseSeconds = seconds;

            await assert.rejects(
                f.run(),
                /executor_invalid_lease_duration/
            );

            assertNoReservation(f);
        }
    );
}

for (const seconds of [30, 3600]) {
    await test(
        "Valid lease boundary accepted: " + seconds,
        async () => {
            const f = fixture();

            f.financial.leaseSeconds = seconds;

            const r = await f.run();

            assert.equal(r.action, "progress");
        }
    );
}

await test("Changed durable state returns retry", async () => {
    const f = fixture();

    Object.assign(f.response, {
        action: "retry",
        reason: "execution_state_changed",
        contractId: "6",
        paymentId: "2"
    });

    delete f.response.reservation;

    const r = await f.run();

    assert.equal(r.action, "retry");
    assert.equal(r.reason, "execution_state_changed");
    assert.equal(r.paymentId, "2");
});

await test("Malformed retry response rejected", async () => {
    const f = fixture();

    Object.assign(f.response, {
        action: "retry",
        reason: "execution_state_changed",
        contractId: "99",
        paymentId: "2"
    });

    await assert.rejects(
        f.run(),
        /executor_invalid_retry_result/
    );
});

for (const [field, value] of [
    ["contractId", "99"],
    ["obligationId", "99"],
    ["paymentId", "99"],
    ["chainId", "1"],
    ["signerAddress", "0x" + "77".repeat(20)],
    ["nonce", "7"],
    ["recoveryRequired", true],
    ["token", "invalid-token"]
]) {
    await test(
        "Inconsistent reservation rejected: " + field,
        async () => {
            const f = fixture();

            f.reservation[field] = value;

            await assert.rejects(
                f.run(),
                /executor_invalid_reservation_result/
            );
        }
    );
}

await test("Missing reservation result rejected", async () => {
    const f = fixture();

    delete f.response.reservation;

    await assert.rejects(
        f.run(),
        /executor_invalid_reservation_result/
    );
});

await test("Provider failure prevents reservation", async () => {
    const f = fixture();

    f.provider.getTransactionCount =
        async () => {
            throw new Error("provider_unavailable");
        };

    await assert.rejects(
        f.run(),
        /provider_unavailable/
    );

    assertNoReservation(f);
});

await test("Reservation database failure propagates", async () => {
    const f = fixture();

    f.repository.reserveExecutionPayment =
        async () => {
            throw new Error("reservation_failed");
        };

    await assert.rejects(
        f.run(),
        /reservation_failed/
    );

    assert.equal(f.calls.at(-1), "rollback");
});

await test("Uncertain reservation commit stops invocation", async () => {
    const f = fixture();

    const original =
        f.repository.withTransaction.bind(f.repository);

    f.repository.withTransaction = async fn => {
        const r = await original(fn);

        if (r?.action === "reserved") {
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

    // Simulate a committed reservation whose
    // acknowledgement was lost.
    f.state.action = "wait";
    f.state.reason = "execution_signer_lease_active";

    const r = await f.run();

    assert.equal(r.action, "wait");

    assert.equal(
        f.calls.filter(c => c === "reserve").length,
        1
    );
});

await test("Active lease bypasses blockchain access", async () => {
    const f = fixture("wait");

    const r = await f.run();

    assert.equal(r.action, "wait");

    assert.deepEqual(f.calls, [
        "begin", "read", "commit"
    ]);
});

await test("Blocked state bypasses blockchain access", async () => {
    const f = fixture("blocked");

    const r = await f.run();

    assert.equal(r.action, "blocked");

    assert.deepEqual(f.calls, [
        "begin", "read", "commit"
    ]);
});

await test("Reservation result excludes private lease token", async () => {
    const f = fixture();

    const r = await f.run();

    assert.equal("token" in r, false);
    assert.equal("reservation" in r, false);
    assert.equal(JSON.stringify(r).includes(token), false);
});

await test("Reservation result is immutable", async () => {
    const r = await fixture().run();

    assert.equal(Object.isFrozen(r), true);
});

await test("Recovery result is immutable", async () => {
    const r = await fixture("recover").run();

    assert.equal(Object.isFrozen(r), true);
});

console.log(
    "ALL " + passed +
    " EXECUTOR RESERVATION TESTS PASSED"
);
