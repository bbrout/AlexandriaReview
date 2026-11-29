import assert from "node:assert/strict";

import {
    Interface,
    keccak256
} from "ethers";

import {
    broadcastPersistedTransaction
} from "../../lib/settlement/broadcast.js";

const hash = "0x" + "ab".repeat(32);
const otherHash = "0x" + "cd".repeat(32);
const blockHash = "0x" + "ef".repeat(32);

const signer = "0x" + "12".repeat(20);
const escrow = "0x" + "34".repeat(20);
const author = "0x" + "56".repeat(20);
const recipient = "0x" + "78".repeat(20);

const code = "0x6001600055";
const expectedBytecodeHash = keccak256(code);

const abi = new Interface([
    "function owner() view returns (address)",
    "function paused() view returns (bool)",
    "function balanceOf(address author) view returns (uint256)"
]);

let passed = 0;

function fixture() {
    const state = {
        loads: 0,
        ownershipChecks: 0,
        broadcasts: 0,
        acknowledgements: 0,
        fundingChecks: 0,
        owner: signer,
        paused: false,
        authorBalance: 1000000n,
        signerBalance: 1000000n,
        nonce: 6,
        code,
        bytes: null,
        acknowledgement: null,
        events: []
    };

    const obligation = {
        id: "1",
        contract_id: "6",
        chain_id: "11155111",
        escrow_address: escrow,
        author_wallet: author,
        status: "settling"
    };

    const payment = {
        id: "2",
        obligation_id: "1",
        recipient_wallet: recipient,
        amount_wei: "100000",
        payment_reason: "reviewer_payment_contract_6",
        status: "executing"
    };

    const persisted = {
        attemptId: "1",
        paymentId: "2",
        txHash: hash,
        signedTransaction: "0x123456",
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6",
        gasLimit: "100000",
        maxFeePerGasWei: "2",
        maxPriorityFeePerGasWei: "1",
        maximumGasCostWei: "200000",
        status: "signed",
        broadcastCandidate: true
    };

    const reservation = {
        contractId: "6",
        obligationId: "1",
        paymentId: "2",
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6"
    };

    const repository = {
        async withTransaction(fn) {
            return fn({});
        },

        async requireOwnedSigner() {
            state.ownershipChecks++;
            state.events.push("ownership");
        },

        async getPersistedTransaction(conn, reservation) {
            // Reproduce the actual repository's internal
            // signer ownership enforcement.
            await repository.requireOwnedSigner(
                conn,
                reservation
            );

            state.loads++;

            const result = { ...persisted };

            await repository.requireOwnedSigner(
                conn,
                reservation
            );

            return result;
        },

        async getObligationByContract() {
            return {
                obligation: { ...obligation },
                payments: [{ ...payment }]
            };
        },

        async recordBroadcastAcknowledgement(
            conn,
            reservation,
            acknowledgement
        ) {
            state.acknowledgements++;
            state.acknowledgement = acknowledgement;
            state.events.push("acknowledgement");

            return {
                alreadyRecorded: false
            };
        }
    };

    const provider = {
        async getNetwork() {
            return { chainId: 11155111n };
        },

        async getBlock() {
            return {
                number: 100,
                hash: blockHash
            };
        },

        async getCode() {
            return state.code;
        },

        async getBalance() {
            return state.signerBalance;
        },

        async call(transaction) {
            const parsed = abi.parseTransaction({
                data: transaction.data
            });

            switch (parsed.name) {
                case "owner":
                    return abi.encodeFunctionResult(
                        "owner",
                        [state.owner]
                    );

                case "paused":
                    return abi.encodeFunctionResult(
                        "paused",
                        [state.paused]
                    );

                case "balanceOf":
                    state.fundingChecks++;
                    state.events.push("funding");

                    assert.equal(
                        parsed.args[0].toLowerCase(),
                        author
                    );

                    return abi.encodeFunctionResult(
                        "balanceOf",
                        [state.authorBalance]
                    );

                default:
                    throw new Error(
                        "unexpected_contract_call"
                    );
            }
        },

        async getTransactionReceipt() {
            return null;
        },

        async getTransaction() {
            return null;
        },

        async getTransactionCount() {
            return state.nonce;
        },

        async broadcastTransaction(bytes) {
            state.broadcasts++;
            state.bytes = bytes;
            state.events.push("broadcast");

            return { hash };
        }
    };

    return {
        state,
        obligation,
        payment,
        persisted,
        repository,
        provider,
        reservation,
        expectedBytecodeHash,
        gasBudgetWei: "300000"
    };
}

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function expectRejected(f, pattern) {
    await assert.rejects(
        broadcastPersistedTransaction(f),
        pattern
    );

    assert.equal(f.state.broadcasts, 0);
    assert.equal(f.state.acknowledgements, 0);
}

await test("Complete authorized broadcast", async () => {
    const f = fixture();
    const r = await broadcastPersistedTransaction(f);

    assert.equal(r.action, "broadcast");
    assert.equal(r.acknowledgementRecorded, true);
    assert.equal(f.state.broadcasts, 1);
    assert.equal(f.state.acknowledgements, 1);
    assert.equal(f.state.fundingChecks, 1);
});

await test("Original signed transaction preserved", async () => {
    const f = fixture();

    await broadcastPersistedTransaction(f);

    assert.equal(
        f.state.bytes,
        f.persisted.signedTransaction
    );
});

await test("Funding checked before broadcast", async () => {
    const f = fixture();

    await broadcastPersistedTransaction(f);

    assert.ok(
        f.state.events.indexOf("funding") <
        f.state.events.indexOf("broadcast")
    );
});

await test("Acknowledgement follows broadcast", async () => {
    const f = fixture();

    await broadcastPersistedTransaction(f);

    assert.ok(
        f.state.events.indexOf("broadcast") <
        f.state.events.indexOf("acknowledgement")
    );

    assert.equal(
        f.state.acknowledgement.txHash,
        hash
    );
});

await test("Wrong blockchain rejected", async () => {
    const f = fixture();

    f.provider.getNetwork = async () => ({
        chainId: 1n
    });

    await expectRejected(
        f,
        /blockchain_chain_mismatch/
    );
});

await test("Wrong escrow bytecode rejected", async () => {
    const f = fixture();

    f.state.code = "0x6002";

    await expectRejected(
        f,
        /escrow_bytecode_mismatch/
    );
});

await test("Undeployed escrow rejected", async () => {
    const f = fixture();

    f.state.code = "0x";

    await expectRejected(
        f,
        /escrow_contract_not_deployed/
    );
});

await test("Wrong escrow owner rejected", async () => {
    const f = fixture();

    f.state.owner = recipient;

    await expectRejected(
        f,
        /escrow_signer_not_owner/
    );
});

await test("Paused escrow rejected", async () => {
    const f = fixture();

    f.state.paused = true;

    await expectRejected(
        f,
        /escrow_contract_paused/
    );
});

await test("Insufficient author escrow rejected", async () => {
    const f = fixture();

    f.state.authorBalance = 99999n;

    await expectRejected(
        f,
        /insufficient_author_escrow/
    );
});

await test("Insufficient signer gas funds rejected", async () => {
    const f = fixture();

    f.state.signerBalance = 199999n;

    await expectRejected(
        f,
        /insufficient_signer_gas_funds/
    );
});

await test("Excessive gas expenditure rejected", async () => {
    const f = fixture();

    f.gasBudgetWei = "199999";

    await expectRejected(
        f,
        /transaction_gas_budget_exceeded/
    );
});

await test("Missing gas budget rejected", async () => {
    const f = fixture();

    delete f.gasBudgetWei;

    await expectRejected(
        f,
        /invalid_gas_budget/
    );
});

await test("Missing bytecode hash rejected", async () => {
    const f = fixture();

    delete f.expectedBytecodeHash;

    await expectRejected(
        f,
        /invalid_expected_bytecode_hash/
    );
});

await test("Non-executing payment rejected", async () => {
    const f = fixture();

    f.payment.status = "pending";

    await expectRejected(
        f,
        /payment_not_executable/
    );
});

await test("Non-settling obligation rejected", async () => {
    const f = fixture();

    f.obligation.status = "awaiting_publication";

    await expectRejected(
        f,
        /payment_not_executable/
    );
});

await test("Missing obligation rejected", async () => {
    const f = fixture();

    f.repository.getObligationByContract =
        async () => null;

    await expectRejected(
        f,
        /settlement_obligation_not_found/
    );
});

await test("Missing payment rejected", async () => {
    const f = fixture();

    f.repository.getObligationByContract =
        async () => ({
            obligation: f.obligation,
            payments: []
        });

    await expectRejected(
        f,
        /payment_not_found/
    );
});

await test("Consumed nonce prevents broadcast", async () => {
    const f = fixture();

    f.state.nonce = 7;

    const r = await broadcastPersistedTransaction(f);

    assert.notEqual(r.action, "broadcast");
    assert.equal(f.state.broadcasts, 0);
    assert.equal(f.state.acknowledgements, 0);
});

await test("Nonce changes after funding verification", async () => {
    const f = fixture();

    f.provider.getTransactionCount = async () =>
        f.state.fundingChecks ? 7 : 6;

    const r = await broadcastPersistedTransaction(f);

    assert.notEqual(r.action, "broadcast");
    assert.equal(f.state.broadcasts, 0);
    assert.equal(f.state.acknowledgements, 0);
});

await test("Final ownership loss prevents broadcast", async () => {
    const f = fixture();

    f.repository.requireOwnedSigner = async () => {
        f.state.ownershipChecks++;

        if (f.state.fundingChecks > 0) {
            throw new Error("ownership_lost");
        }
    };

    await expectRejected(f, /ownership_lost/);
});

await test("Final transaction alteration blocks", async () => {
    const f = fixture();

    const originalLoad =
        f.repository.getPersistedTransaction.bind(
            f.repository
        );

    f.repository.getPersistedTransaction =
        async (conn, reservation) => {
            const persisted = await originalLoad(
                conn,
                reservation
            );

            return {
                ...persisted,
                signedTransaction:
                    f.state.fundingChecks
                        ? "0x654321"
                        : persisted.signedTransaction
            };
        };

    const r = await broadcastPersistedTransaction(f);

    assert.equal(r.action, "blocked");
    assert.equal(
        r.reason,
        "broadcast_authorization_changed"
    );

    assert.equal(f.state.broadcasts, 0);
    assert.equal(f.state.acknowledgements, 0);
});

await test("RPC failure preserves uncertain outcome", async () => {
    const f = fixture();

    f.provider.broadcastTransaction = async () => {
        f.state.broadcasts++;
        throw new Error("RPC disconnected");
    };

    const r = await broadcastPersistedTransaction(f);

    assert.equal(r.action, "reconcile");
    assert.equal(
        r.reason,
        "broadcast_outcome_unknown"
    );

    assert.equal(f.state.broadcasts, 1);
    assert.equal(f.state.acknowledgements, 0);
});

await test("Wrong returned hash prevents acknowledgement", async () => {
    const f = fixture();

    f.provider.broadcastTransaction = async () => {
        f.state.broadcasts++;
        return { hash: otherHash };
    };

    const r = await broadcastPersistedTransaction(f);

    assert.equal(r.action, "blocked");
    assert.equal(f.state.acknowledgements, 0);
});

await test("Missing RPC response prevents acknowledgement", async () => {
    const f = fixture();

    f.provider.broadcastTransaction = async () => {
        f.state.broadcasts++;
        return null;
    };

    const r = await broadcastPersistedTransaction(f);

    assert.equal(r.action, "blocked");
    assert.equal(f.state.acknowledgements, 0);
});

await test("Database acknowledgement failure requires reconciliation", async () => {
    const f = fixture();

    f.repository.recordBroadcastAcknowledgement =
        async () => {
            throw new Error("database_connection_lost");
        };

    const r = await broadcastPersistedTransaction(f);

    assert.equal(r.action, "reconcile");

    assert.equal(
        r.reason,
        "broadcast_acknowledgement_outcome_unknown"
    );

    assert.equal(f.state.broadcasts, 1);
});

await test("Repeated acknowledgement supported", async () => {
    const f = fixture();

    f.repository.recordBroadcastAcknowledgement =
        async () => ({
            alreadyRecorded: true
        });

    const r = await broadcastPersistedTransaction(f);

    assert.equal(r.action, "broadcast");
    assert.equal(r.acknowledgementRecorded, true);
    assert.equal(r.alreadyRecorded, true);
});

await test("Successful result is immutable", async () => {
    const f = fixture();

    const r = await broadcastPersistedTransaction(f);

    assert.equal(Object.isFrozen(r), true);
});

console.log(
    `ALL ${passed} INTEGRATED BROADCAST TESTS PASSED`
);
