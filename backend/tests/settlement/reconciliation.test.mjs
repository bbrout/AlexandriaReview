import assert from "node:assert/strict";

import {
    reconcilePersistedTransaction
} from "../../lib/settlement/blockchain.js";

const hash = "0x" + "ab".repeat(32);
const otherHash = "0x" + "cd".repeat(32);
const blockHash = "0x" + "ef".repeat(32);

const signer = "0x" + "12".repeat(20);
const otherSigner = "0x" + "34".repeat(20);

let passed = 0;

function fixture() {
    const state = {
        chainId: 11155111n,
        receipt: null,
        transaction: null,
        latestNonce: 6,
        pendingNonce: 6,
        block: {
            number: 100,
            hash: blockHash
        },
        calls: []
    };

    const persisted = {
        txHash: hash,
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6",
        status: "signed"
    };

    const provider = {
        async getNetwork() {
            state.calls.push("network");
            return { chainId: state.chainId };
        },

        async getTransactionReceipt(h) {
            state.calls.push("receipt");
            assert.equal(h, hash);
            return state.receipt;
        },

        async getTransaction(h) {
            state.calls.push("transaction");
            assert.equal(h, hash);
            return state.transaction;
        },

        async getBlock(number) {
            state.calls.push("block");
            assert.equal(number, 100);
            return state.block;
        },

        async getTransactionCount(address, tag) {
            assert.equal(address, signer);
            state.calls.push(tag);

            if (tag === "latest") {
                return state.latestNonce;
            }

            if (tag === "pending") {
                return state.pendingNonce;
            }

            throw new Error("unexpected_nonce_request");
        }
    };

    return { state, persisted, provider };
}

function receipt(overrides = {}) {
    return {
        hash,
        from: signer,
        blockNumber: 100,
        blockHash,
        status: 1,
        ...overrides
    };
}

function transaction(overrides = {}) {
    return {
        hash,
        from: signer,
        chainId: 11155111n,
        nonce: 6,
        blockNumber: null,
        ...overrides
    };
}

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function reconcile(f) {
    return reconcilePersistedTransaction({
        provider: f.provider,
        persisted: f.persisted
    });
}

async function expectResult(
    f,
    action,
    reason
) {
    const r = await reconcile(f);

    assert.equal(r.action, action);
    assert.equal(r.reason, reason);
    assert.equal(r.txHash, hash);
    assert.equal(r.nonce, "6");

    return r;
}

async function expectRejected(f, pattern) {
    await assert.rejects(
        () => reconcile(f),
        pattern
    );
}

await test("Signed transaction eligible for broadcast", async () => {
    const f = fixture();

    const r = await expectResult(
        f,
        "broadcast_candidate",
        "transaction_unknown_reserved_nonce_available"
    );

    assert.equal(r.latestNonce, "6");
    assert.equal(r.pendingNonce, "6");
});

await test("Previously broadcast transaction eligible for rebroadcast", async () => {
    const f = fixture();

    f.persisted.status = "broadcast";

    await expectResult(
        f,
        "broadcast_candidate",
        "transaction_unknown_reserved_nonce_available"
    );
});

await test("Malformed persisted hash rejected", async () => {
    const f = fixture();

    f.persisted.txHash = "invalid";

    await expectRejected(
        f,
        /invalid_persisted_transaction_hash/
    );

    assert.equal(f.state.calls.length, 0);
});

await test("Invalid persisted status rejected", async () => {
    const f = fixture();

    f.persisted.status = "unknown";

    await expectRejected(
        f,
        /invalid_persisted_transaction_status/
    );
});

await test("Invalid persisted chain rejected", async () => {
    const f = fixture();

    f.persisted.chainId = "invalid";

    await expectRejected(
        f,
        /invalid_chain_id/
    );
});

await test("Invalid persisted nonce rejected", async () => {
    const f = fixture();

    f.persisted.nonce = "-1";

    await expectRejected(
        f,
        /invalid_nonce/
    );
});

await test("Wrong blockchain rejected", async () => {
    const f = fixture();

    f.state.chainId = 1n;

    await expectRejected(
        f,
        /blockchain_chain_mismatch/
    );
});

await test("Blocked transaction requires manual reconciliation", async () => {
    const f = fixture();

    f.persisted.status = "blocked";

    await expectResult(
        f,
        "blocked",
        "persisted_transaction_requires_manual_reconciliation"
    );

    assert.deepEqual(f.state.calls, ["network"]);
});

await test("Superseded transaction requires manual reconciliation", async () => {
    const f = fixture();

    f.persisted.status = "superseded";

    await expectResult(
        f,
        "blocked",
        "persisted_transaction_requires_manual_reconciliation"
    );

    assert.deepEqual(f.state.calls, ["network"]);
});

await test("Successful receipt requires verification", async () => {
    const f = fixture();

    f.state.receipt = receipt();

    const r = await expectResult(
        f,
        "verify_receipt",
        "successful_receipt_found"
    );

    assert.equal(r.receiptStatus, 1);
    assert.equal(r.blockNumber, 100);
    assert.equal(r.blockHash, blockHash);

    assert.deepEqual(
        f.state.calls,
        ["network", "receipt", "block"]
    );
});

await test("Reverted receipt requires verification", async () => {
    const f = fixture();

    f.state.receipt = receipt({ status: 0 });

    const r = await expectResult(
        f,
        "verify_receipt",
        "reverted_receipt_found"
    );

    assert.equal(r.receiptStatus, 0);
});

await test("Wrong receipt hash rejected", async () => {
    const f = fixture();

    f.state.receipt = receipt({
        hash: otherHash
    });

    await expectRejected(
        f,
        /receipt_identity_mismatch/
    );
});

await test("Wrong receipt signer rejected", async () => {
    const f = fixture();

    f.state.receipt = receipt({
        from: otherSigner
    });

    await expectRejected(
        f,
        /receipt_identity_mismatch/
    );
});

await test("Invalid receipt block rejected", async () => {
    const f = fixture();

    f.state.receipt = receipt({
        blockNumber: -1
    });

    await expectRejected(
        f,
        /invalid_receipt_block/
    );
});

await test("Invalid receipt status rejected", async () => {
    const f = fixture();

    f.state.receipt = receipt({
        status: 2
    });

    await expectRejected(
        f,
        /invalid_receipt_status/
    );
});

await test("Noncanonical receipt requires waiting", async () => {
    const f = fixture();

    f.state.receipt = receipt();

    f.state.block.hash = otherHash;

    await expectResult(
        f,
        "wait",
        "receipt_not_canonical"
    );
});

await test("Unavailable receipt block requires waiting", async () => {
    const f = fixture();

    f.state.receipt = receipt();
    f.state.block = null;

    await expectResult(
        f,
        "wait",
        "receipt_not_canonical"
    );
});

await test("Known pending transaction requires waiting", async () => {
    const f = fixture();

    f.state.transaction = transaction();

    await expectResult(
        f,
        "wait",
        "transaction_pending"
    );

    assert.deepEqual(
        f.state.calls,
        ["network", "receipt", "transaction"]
    );
});

await test("Mined transaction without receipt requires waiting", async () => {
    const f = fixture();

    f.state.transaction = transaction({
        blockNumber: 100
    });

    await expectResult(
        f,
        "wait",
        "transaction_mined_receipt_unavailable"
    );
});

await test("Wrong network transaction hash rejected", async () => {
    const f = fixture();

    f.state.transaction = transaction({
        hash: otherHash
    });

    await expectRejected(
        f,
        /network_transaction_identity_mismatch/
    );
});

await test("Wrong network transaction signer rejected", async () => {
    const f = fixture();

    f.state.transaction = transaction({
        from: otherSigner
    });

    await expectRejected(
        f,
        /network_transaction_identity_mismatch/
    );
});

await test("Wrong network transaction chain rejected", async () => {
    const f = fixture();

    f.state.transaction = transaction({
        chainId: 1n
    });

    await expectRejected(
        f,
        /network_transaction_identity_mismatch/
    );
});

await test("Wrong network transaction nonce rejected", async () => {
    const f = fixture();

    f.state.transaction = transaction({
        nonce: 7
    });

    await expectRejected(
        f,
        /network_transaction_identity_mismatch/
    );
});

await test("Invalid network nonce rejected", async () => {
    const f = fixture();

    f.state.latestNonce = -1;

    await expectRejected(
        f,
        /invalid_network_nonce/
    );
});

await test("Inconsistent nonce state requires waiting", async () => {
    const f = fixture();

    f.state.latestNonce = 7;
    f.state.pendingNonce = 6;

    await expectResult(
        f,
        "wait",
        "inconsistent_network_nonce_state"
    );
});

await test("Consumed reserved nonce blocks unknown transaction", async () => {
    const f = fixture();

    f.state.latestNonce = 7;
    f.state.pendingNonce = 7;

    const r = await expectResult(
        f,
        "blocked",
        "reserved_nonce_consumed_transaction_unknown"
    );

    assert.equal(r.latestNonce, "7");
    assert.equal(r.pendingNonce, "7");
});

await test("Unknown pending transaction requires waiting", async () => {
    const f = fixture();

    f.state.pendingNonce = 7;

    await expectResult(
        f,
        "wait",
        "reserved_nonce_pending_transaction_unknown"
    );
});

await test("Earlier unresolved nonce requires waiting", async () => {
    const f = fixture();

    f.state.latestNonce = 5;
    f.state.pendingNonce = 6;

    await expectResult(
        f,
        "wait",
        "earlier_signer_nonce_unresolved"
    );
});

for (const status of [
    "confirmed",
    "finalized",
    "reverted"
]) {
    await test(
        `Missing ${status} receipt prevents rebroadcast`,
        async () => {
            const f = fixture();

            f.persisted.status = status;

            await expectResult(
                f,
                "blocked",
                "previous_receipt_no_longer_available"
            );
        }
    );
}

await test("Provider failure propagated", async () => {
    const f = fixture();

    f.provider.getTransactionReceipt = async () => {
        throw new Error("provider_unavailable");
    };

    await expectRejected(
        f,
        /provider_unavailable/
    );
});

await test("Reconciliation request ordering", async () => {
    const f = fixture();

    await reconcile(f);

    assert.deepEqual(f.state.calls, [
        "network",
        "receipt",
        "transaction",
        "latest",
        "pending"
    ]);
});

await test("Reconciliation result immutable", async () => {
    const f = fixture();

    const r = await reconcile(f);

    assert.ok(Object.isFrozen(r));

    assert.throws(() => {
        r.action = "broadcast";
    }, TypeError);
});

assert.equal(passed, 34);

console.log();
console.log(
    `ALL ${passed} TRANSACTION RECONCILIATION TESTS PASSED`
);
