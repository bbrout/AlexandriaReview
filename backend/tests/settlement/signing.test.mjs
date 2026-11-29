import assert from "node:assert/strict";

import {
    Wallet,
    Interface,
    keccak256
} from "ethers";

import {
    prepareDurableTransaction
} from "../../lib/settlement/signing.js";

import {
    executeSettlementStep
} from "../../lib/settlement/executor.js";

import {
    validateSignedTransaction
} from "../../lib/settlement/transactions.js";

const wallet = Wallet.createRandom();
const signerAddress = wallet.address.toLowerCase();

const author = "0x" + "11".repeat(20);
const recipient = "0x" + "22".repeat(20);
const escrow = "0x" + "55".repeat(20);

const bytecode = "0x60006000";
const bytecodeHash = keccak256(bytecode);

const blockHash = "0x" + "ab".repeat(32);

const abi = new Interface([
    "function owner() view returns (address)",
    "function paused() view returns (bool)",
    "function balanceOf(address) view returns (uint256)",
    "function releaseFromAuthor(address,address,uint256,string)"
]);

let passed = 0;

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS: " + name);
}

function fixture() {
    const calls = [];

    let active = null;
    let persisted = null;
    let signedCount = 0;

    const reservation = {
        contractId: "6",
        obligationId: "1",
        paymentId: "2",
        chainId: "11155111",
        signerAddress,
        nonce: "6",
        token: "12345678-1234-1234-1234-123456789abc",
        recoveryRequired: false
    };

    const payment = {
        id: "2",
        obligation_id: "1",
        recipient_role: "reviewer",
        recipient_wallet: recipient,
        amount_wei: "60280000000000000",
        payment_reason: "reviewer_payment_contract_6",
        status: "executing"
    };

    const obligation = {
        id: "1",
        contract_id: "6",
        chain_id: "11155111",
        escrow_address: escrow,
        author_wallet: author,
        status: "settling",
        payments: [payment]
    };

    const gasPolicy = {
        maximumGasLimit: "300000",
        maximumFeePerGasWei: "10000000000",
        maximumPriorityFeePerGasWei: "2000000000",
        maximumGasCostWei: "1000000000000000",
        gasBufferBasisPoints: 2000
    };

    function outside(name) {
        assert.equal(
            active,
            null,
            "External operation inside DB transaction"
        );

        calls.push(name);
    }

    function inside(conn, name) {
        assert.ok(active);
        assert.equal(conn, active);
        calls.push(name);
    }

    const provider = {
        async getNetwork() {
            outside("network");
            return { chainId: 11155111n };
        },

        async getBlock() {
            outside("block");

            return {
                number: 100,
                hash: blockHash
            };
        },

        async getCode() {
            outside("code");
            return bytecode;
        },

        async getBalance() {
            outside("balance");
            return 10000000000000000n;
        },

        async getFeeData() {
            outside("fees");

            return {
                maxFeePerGas: 2000000000n,
                maxPriorityFeePerGas: 1000000000n
            };
        },

        async getTransactionCount() {
            outside("nonce");
            return 6;
        },

        async estimateGas() {
            outside("estimate");
            return 50000n;
        },

        async call(tx) {
            outside("call");

            const parsed =
                abi.parseTransaction({
                    data: tx.data
                });

            switch (parsed.name) {
                case "owner":
                    return abi.encodeFunctionResult(
                        "owner", [signerAddress]
                    );

                case "paused":
                    return abi.encodeFunctionResult(
                        "paused", [false]
                    );

                case "balanceOf":
                    return abi.encodeFunctionResult(
                        "balanceOf",
                        [74000000000000000n]
                    );

                case "releaseFromAuthor":
                    return "0x";

                default:
                    throw new Error(
                        "Unexpected blockchain call"
                    );
            }
        },

        async broadcastTransaction() {
            throw new Error("BROADCAST PROHIBITED");
        }
    };

    const signer = {
        async getAddress() {
            outside("signer-address");
            return wallet.address;
        },

        async signTransaction(transaction) {
            outside("sign");
            signedCount++;

            return wallet.signTransaction(
                transaction
            );
        },

        async sendTransaction() {
            throw new Error("SEND PROHIBITED");
        }
    };

    function makePersisted(signedTransaction) {
        const validated =
            validateSignedTransaction({
                signedTransaction,
                reservation,
                obligation,
                payment
            });

        return {
            ...validated,
            attemptId: "10",
            paymentId: reservation.paymentId,
            status: "signed",
            broadcastCandidate: true
        };
    }

    const repository = {
        async withTransaction(fn) {
            assert.equal(active, null);

            const conn = {};
            const snapshot =
                structuredClone(persisted);

            active = conn;
            calls.push("begin");

            try {
                const r = await fn(conn);
                calls.push("commit");
                return r;
            } catch (error) {
                persisted = snapshot;
                calls.push("rollback");
                throw error;
            } finally {
                active = null;
            }
        },

        async getPersistedTransaction(conn, r) {
            inside(conn, "retrieve");
            assert.deepEqual(r, reservation);

            return structuredClone(persisted);
        },

        async getObligationByContract(conn, id) {
            inside(conn, "obligation");
            assert.equal(id, "6");

            return structuredClone({
                obligation,
                payments: obligation.payments
            });
        },

        async requireOwnedSigner(conn, r) {
            inside(conn, "ownership");
            assert.deepEqual(r, reservation);
            return true;
        },

        async renewSignerLease(conn, r) {
            inside(conn, "renew");
            assert.deepEqual(r, reservation);
            return true;
        },

        async persistSignedTransaction(
            conn, r, signedTransaction
        ) {
            inside(conn, "persist");
            assert.deepEqual(r, reservation);
            assert.equal(persisted, null);

            persisted =
                makePersisted(signedTransaction);

            return {
                attemptId: persisted.attemptId,
                paymentId: r.paymentId,
                txHash: persisted.txHash,
                status: persisted.status,
                alreadyPersisted: false
            };
        }
    };

    const input = {
        repository,
        provider,
        signer,
        reservation,
        expectedBytecodeHash: bytecodeHash,
        gasPolicy
    };

    async function seed(status = "signed") {
        const signed = await wallet.signTransaction({
            type: 2,
            chainId: 11155111n,
            nonce: 6,
            to: escrow,
            value: 0n,
            data: abi.encodeFunctionData(
                "releaseFromAuthor",
                [
                    author,
                    recipient,
                    BigInt(payment.amount_wei),
                    payment.payment_reason
                ]
            ),
            gasLimit: 60000n,
            maxFeePerGas: 2000000000n,
            maxPriorityFeePerGas: 1000000000n
        });

        persisted = makePersisted(signed);
        persisted.status = status;

        return structuredClone(persisted);
    }

    return {
        calls,
        input,
        provider,
        signer,
        repository,
        reservation,
        obligation,
        payment,
        gasPolicy,
        seed,
        signedCount: () => signedCount,
        persisted: () => persisted,
        run: () => prepareDurableTransaction(input)
    };
}

await test("New transaction signed and durably persisted", async () => {
    const f = fixture();
    const r = await f.run();

    assert.equal(r.action, "prepared");

    assert.equal(
        r.reason,
        "signed_transaction_durably_persisted"
    );

    assert.equal(r.recovered, false);
    assert.equal(r.paymentId, "2");
    assert.equal(r.attemptId, "10");
    assert.equal(f.signedCount(), 1);

    assert.equal(
        r.txHash,
        f.persisted().txHash
    );
});

await test("Committed transaction retrieved after persistence", async () => {
    const f = fixture();
    await f.run();

    const index = f.calls.indexOf("persist");

    assert.deepEqual(
        f.calls.slice(index),
        [
            "persist", "commit",
            "begin", "retrieve", "commit"
        ]
    );
});

await test("Lease renewed before signing", async () => {
    const f = fixture();
    await f.run();

    const renew = f.calls.indexOf("renew");
    const sign = f.calls.indexOf("sign");

    assert.ok(renew >= 0);
    assert.ok(sign > renew);

    assert.ok(
        f.calls.slice(renew, sign)
            .includes("commit")
    );
});

await test("Persisted gas parameters match prepared transaction", async () => {
    const f = fixture();
    await f.run();

    const p = f.persisted();

    assert.equal(p.gasLimit, "60000");

    assert.equal(
        p.maxFeePerGasWei,
        "2000000000"
    );

    assert.equal(
        p.maximumGasCostWei,
        "120000000000000"
    );
});

for (const status of [
    "signed", "broadcast", "confirmed"
]) {
    await test(
        "Existing transaction recovered: " + status,
        async () => {
            const f = fixture();
            const original = await f.seed(status);

            const r = await f.run();

            assert.equal(r.action, "prepared");
            assert.equal(r.recovered, true);
            assert.equal(r.status, status);
            assert.equal(r.txHash, original.txHash);
            assert.equal(f.signedCount(), 0);

            assert.deepEqual(f.calls, [
                "begin", "retrieve", "commit"
            ]);
        }
    );
}

await test("Repeated invocation does not sign again", async () => {
    const f = fixture();

    const first = await f.run();
    const second = await f.run();

    assert.equal(first.txHash, second.txHash);
    assert.equal(second.recovered, true);
    assert.equal(f.signedCount(), 1);
});

await test("Recovered transaction requires no signing wallet", async () => {
    const f = fixture();
    await f.seed();

    f.input.signer = null;

    const r = await f.run();

    assert.equal(r.recovered, true);
    assert.equal(f.signedCount(), 0);
});

await test("Wrong signing wallet rejected", async () => {
    const f = fixture();

    f.signer.getAddress =
        async () => recipient;

    await assert.rejects(
        f.run(),
        /signing_signer_mismatch/
    );

    assert.equal(f.signedCount(), 0);
    assert.equal(f.persisted(), null);
});

await test("Wrong obligation rejected", async () => {
    const f = fixture();
    f.obligation.id = "99";

    await assert.rejects(
        f.run(),
        /signing_obligation_mismatch/
    );

    assert.equal(f.signedCount(), 0);
});

await test("Nonexecuting payment rejected", async () => {
    const f = fixture();
    f.payment.status = "pending";

    await assert.rejects(
        f.run(),
        /signing_payment_mismatch/
    );

    assert.equal(f.signedCount(), 0);
});

await test("Wrong blockchain prevents signing", async () => {
    const f = fixture();

    f.provider.getNetwork =
        async () => ({ chainId: 1n });

    await assert.rejects(f.run());

    assert.equal(f.signedCount(), 0);
    assert.equal(f.persisted(), null);
});

await test("Wrong escrow bytecode prevents signing", async () => {
    const f = fixture();

    f.provider.getCode =
        async () => "0x6001";

    await assert.rejects(f.run());

    assert.equal(f.signedCount(), 0);
});

await test("Insufficient signer funds prevent signing", async () => {
    const f = fixture();

    f.provider.getBalance =
        async () => 0n;

    await assert.rejects(f.run());

    assert.equal(f.signedCount(), 0);
    assert.equal(f.persisted(), null);
});

await test("Changed nonce prevents signing", async () => {
    const f = fixture();

    f.provider.getTransactionCount =
        async () => 7;

    await assert.rejects(f.run());

    assert.equal(f.signedCount(), 0);
});

await test("Lost worker ownership prevents signing", async () => {
    const f = fixture();

    f.repository.requireOwnedSigner =
        async () => {
            throw new Error("lease_lost");
        };

    await assert.rejects(
        f.run(),
        /lease_lost/
    );

    assert.equal(f.signedCount(), 0);
});

await test("Lease renewal failure prevents signing", async () => {
    const f = fixture();

    f.repository.renewSignerLease =
        async () => {
            throw new Error("lease_expired");
        };

    await assert.rejects(
        f.run(),
        /lease_expired/
    );

    assert.equal(f.signedCount(), 0);
});

await test("Transaction discovered before signing is recovered", async () => {
    const f = fixture();

    const original =
        f.repository.getPersistedTransaction;

    let reads = 0;

    f.repository.getPersistedTransaction =
        async (conn, r) => {
            reads++;

            if (reads === 2) {
                await f.seed();
            }

            return original(conn, r);
        };

    const r = await f.run();

    assert.equal(r.recovered, true);
    assert.equal(f.signedCount(), 0);
    assert.equal(f.calls.includes("persist"), false);
});

await test("Altered signed gas limit rejected", async () => {
    const f = fixture();

    f.signer.signTransaction =
        async transaction =>
            wallet.signTransaction({
                ...transaction,
                gasLimit: transaction.gasLimit + 1n
            });

    await assert.rejects(
        f.run(),
        /signing_prepared_gas_mismatch/
    );

    assert.equal(f.persisted(), null);
});

await test("Altered signed recipient rejected", async () => {
    const f = fixture();

    f.signer.signTransaction =
        async transaction =>
            wallet.signTransaction({
                ...transaction,
                to: recipient
            });

    await assert.rejects(f.run());

    assert.equal(f.persisted(), null);
});

await test("Persistence failure prevents prepared result", async () => {
    const f = fixture();

    f.repository.persistSignedTransaction =
        async () => {
            throw new Error("persistence_failed");
        };

    await assert.rejects(
        f.run(),
        /persistence_failed/
    );

    assert.equal(f.persisted(), null);
});

await test("Uncertain commit recovered without signing again", async () => {
    const f = fixture();

    const original =
        f.repository.withTransaction;

    let lostAcknowledgement = false;

    f.repository.withTransaction =
        async fn => {
            const r = await original(fn);

            if (
                r?.alreadyPersisted === false &&
                !lostAcknowledgement
            ) {
                lostAcknowledgement = true;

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

    assert.ok(f.persisted());
    assert.equal(f.signedCount(), 1);

    const recovered = await f.run();

    assert.equal(recovered.recovered, true);
    assert.equal(f.signedCount(), 1);

    assert.equal(
        recovered.txHash,
        f.persisted().txHash
    );
});

await test("Missing committed retrieval rejected", async () => {
    const f = fixture();

    const original =
        f.repository.getPersistedTransaction;

    f.repository.getPersistedTransaction =
        async (conn, r) => {
            const p = await original(conn, r);

            return p === null ? p : null;
        };

    await assert.rejects(
        f.run(),
        /signing_persisted_identity_mismatch/
    );
});

await test("Changed committed bytes rejected", async () => {
    const f = fixture();

    const original =
        f.repository.getPersistedTransaction;

    f.repository.getPersistedTransaction =
        async (conn, r) => {
            const p = await original(conn, r);

            if (p) {
                p.signedTransaction = "0x1234";
            }

            return p;
        };

    await assert.rejects(
        f.run(),
        /signing_committed_transaction_mismatch/
    );
});

for (const [field, value] of [
    ["paymentId", "99"],
    ["chainId", "1"],
    ["signerAddress", recipient],
    ["nonce", "7"],
    ["status", "reverted"],
    ["txHash", "invalid"]
]) {
    await test(
        "Inconsistent recovered identity rejected: " +
            field,
        async () => {
            const f = fixture();
            await f.seed();

            f.persisted()[field] = value;

            await assert.rejects(
                f.run(),
                /signing_persisted_identity_mismatch/
            );

            assert.equal(f.signedCount(), 0);
        }
    );
}

await test("Prepared result excludes sensitive data", async () => {
    const f = fixture();
    const r = await f.run();

    const serialized = JSON.stringify(r);

    assert.equal(
        serialized.includes(
            f.reservation.token
        ),
        false
    );

    assert.equal(
        serialized.includes(
            f.persisted().signedTransaction
        ),
        false
    );

    assert.equal("signedTransaction" in r, false);
    assert.equal("token" in r, false);
    assert.equal(Object.isFrozen(r), true);
});


// EXECUTOR SIGNING INTEGRATION TESTS

function executorFixture(action = "reserve") {
    const f = fixture();

    const state = {
        action,
        reason: "execution_test",
        contractId: "6",
        obligationId: "1",
        paymentId: "2",
        chainId: "11155111",
        signerAddress,
        nonce: "6",
        attemptId: null
    };

    f.reservation.recoveryRequired =
        action === "recover";

    const financial = {
        provider: f.provider,
        signerAddress,
        chainId: "11155111",
        leaseSeconds: 300,
        enableSigning: true,
        signer: f.signer,
        expectedBytecodeHash: bytecodeHash,
        gasPolicy: f.gasPolicy
    };

    Object.assign(f.repository, {
        async getSettlementExecutionState(conn, id) {
            assert.ok(conn);
            assert.equal(id, "6");

            f.calls.push("execution-read");

            return { ...state };
        },

        async reserveExecutionPayment(conn, input) {
            assert.ok(conn);

            f.calls.push("guarded-reserve");

            assert.deepEqual(input, {
                contractId: "6",
                obligationId: "1",
                paymentId: "2",
                chainId: "11155111",
                signerAddress,
                nonce: "6",
                leaseSeconds: 300,
                expectedAction: state.action
            });

            return {
                action: "reserved",
                reason: "execution_payment_reserved",
                reservation: {
                    ...f.reservation
                }
            };
        },

        async authorizeSettlement() {
            throw new Error(
                "Unexpected authorization"
            );
        },

        async completeSettlementObligation() {
            throw new Error(
                "Unexpected completion"
            );
        }
    });

    return {
        ...f,
        state,
        financial,

        execute() {
            return executeSettlementStep({
                repository: f.repository,
                contractId: "6",
                financial
            });
        }
    };
}

await test("Executor reserves and durably signs payment", async () => {
    const f = executorFixture();
    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_signed_transaction_persisted"
    );

    assert.equal(r.contractId, "6");
    assert.equal(r.paymentId, "2");
    assert.equal(r.obligationId, "1");
    assert.equal(r.attemptId, "10");
    assert.equal(r.nonce, "6");
    assert.equal(r.transactionStatus, "signed");
    assert.equal(r.recovered, false);
    assert.equal(f.signedCount(), 1);
    assert.equal(r.txHash, f.persisted().txHash);
});

await test("Reservation committed before signing begins", async () => {
    const f = executorFixture();
    await f.execute();

    const reserve =
        f.calls.indexOf("guarded-reserve");

    const retrieve =
        f.calls.indexOf("retrieve");

    const sign =
        f.calls.indexOf("sign");

    assert.ok(reserve >= 0);
    assert.ok(retrieve > reserve);
    assert.ok(sign > retrieve);

    assert.ok(
        f.calls.slice(reserve, retrieve)
            .includes("commit")
    );
});

await test("Executor confirms committed signed transaction", async () => {
    const f = executorFixture();
    await f.execute();

    const index = f.calls.indexOf("persist");

    assert.deepEqual(
        f.calls.slice(index),
        [
            "persist", "commit",
            "begin", "retrieve", "commit"
        ]
    );
});

for (const status of [
    "signed", "broadcast", "confirmed"
]) {
    await test(
        "Executor recovers existing transaction: " + status,
        async () => {
            const f = executorFixture("recover");

            const original = await f.seed(status);

            f.state.attemptId = "10";
            f.financial.signer = null;

            const r = await f.execute();

            assert.equal(r.action, "progress");

            assert.equal(
                r.reason,
                "executor_signed_transaction_recovered"
            );

            assert.equal(r.recovered, true);
            assert.equal(r.transactionStatus, status);
            assert.equal(r.txHash, original.txHash);
            assert.equal(f.signedCount(), 0);
            assert.equal(f.calls.includes("persist"), false);
        }
    );
}

await test("Executor recovers reservation without signed bytes", async () => {
    const f = executorFixture("recover");

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_signed_transaction_persisted"
    );

    assert.equal(f.signedCount(), 1);
    assert.ok(f.persisted());
});

await test("Missing signing wallet prevents reservation", async () => {
    const f = executorFixture();

    f.financial.signer = null;

    await assert.rejects(
        f.execute(),
        /executor_signing_wallet_missing/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Incorrect signing wallet prevents reservation", async () => {
    const f = executorFixture();

    f.signer.getAddress =
        async () => recipient;

    await assert.rejects(
        f.execute(),
        /executor_signing_wallet_mismatch/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

for (const [name, mutate] of [
    [
        "nonboolean signing switch",
        f => f.financial.enableSigning = "true"
    ],
    [
        "missing bytecode hash",
        f => delete f.financial.expectedBytecodeHash
    ],
    [
        "malformed bytecode hash",
        f => f.financial.expectedBytecodeHash = "invalid"
    ],
    [
        "missing gas policy",
        f => delete f.financial.gasPolicy
    ]
]) {
    await test(
        "Invalid signing configuration rejected: " + name,
        async () => {
            const f = executorFixture();
            mutate(f);

            await assert.rejects(
                f.execute(),
                /executor_invalid_signing_configuration/
            );

            assert.equal(
                f.calls.includes("guarded-reserve"),
                false
            );
        }
    );
}

for (const method of [
    "getPersistedTransaction",
    "getObligationByContract",
    "requireOwnedSigner",
    "persistSignedTransaction",
    "renewSignerLease"
]) {
    await test(
        "Missing signing dependency rejected: " + method,
        async () => {
            const f = executorFixture();

            delete f.repository[method];

            await assert.rejects(
                f.execute(),
                /executor_signing_method_missing/
            );

            assert.equal(
                f.calls.includes("guarded-reserve"),
                false
            );
        }
    );
}

await test("Stale reservation selection prevents signing", async () => {
    const f = executorFixture();

    f.repository.reserveExecutionPayment =
        async () => ({
            action: "retry",
            reason: "execution_state_changed",
            contractId: "6",
            paymentId: "2"
        });

    const r = await f.execute();

    assert.equal(r.action, "retry");
    assert.equal(f.signedCount(), 0);
    assert.equal(f.persisted(), null);
    assert.equal(f.calls.includes("retrieve"), false);
});

await test("Uncertain reservation commit prevents signing", async () => {
    const f = executorFixture();

    const original =
        f.repository.withTransaction;

    f.repository.withTransaction =
        async fn => {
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
        f.execute(),
        {
            code:
                "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
        }
    );

    assert.equal(f.signedCount(), 0);
    assert.equal(f.persisted(), null);
});

await test("Signing failure propagates through executor", async () => {
    const f = executorFixture();

    f.signer.signTransaction =
        async () => {
            throw new Error("signing_failed");
        };

    await assert.rejects(
        f.execute(),
        /signing_failed/
    );

    assert.equal(f.persisted(), null);
});

await test("Persistence failure prevents executor progress", async () => {
    const f = executorFixture();

    f.repository.persistSignedTransaction =
        async () => {
            throw new Error("persistence_failed");
        };

    await assert.rejects(
        f.execute(),
        /persistence_failed/
    );

    assert.equal(f.persisted(), null);
});

await test("Uncertain signing commit recovered by later invocation", async () => {
    const f = executorFixture();

    const original =
        f.repository.withTransaction;

    let lostAcknowledgement = false;

    f.repository.withTransaction =
        async fn => {
            const r = await original(fn);

            if (
                r?.alreadyPersisted === false &&
                !lostAcknowledgement
            ) {
                lostAcknowledgement = true;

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
        f.execute(),
        {
            code:
                "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
        }
    );

    assert.equal(f.signedCount(), 1);
    assert.ok(f.persisted());

    const originalHash = f.persisted().txHash;

    // Simulate a later invocation after lease expiry.
    f.state.action = "recover";
    f.state.attemptId = "10";
    f.reservation.recoveryRequired = true;

    const r = await f.execute();

    assert.equal(r.recovered, true);
    assert.equal(r.txHash, originalHash);
    assert.equal(f.signedCount(), 1);
});

await test("Active lease prevents signing-enabled execution", async () => {
    const f = executorFixture("wait");

    const r = await f.execute();

    assert.equal(r.action, "wait");
    assert.equal(f.signedCount(), 0);
    assert.equal(f.persisted(), null);

    assert.deepEqual(f.calls, [
        "begin", "execution-read", "commit"
    ]);
});

await test("Blocked state prevents signing-enabled execution", async () => {
    const f = executorFixture("blocked");

    const r = await f.execute();

    assert.equal(r.action, "blocked");
    assert.equal(f.signedCount(), 0);

    assert.deepEqual(f.calls, [
        "begin", "execution-read", "commit"
    ]);
});

await test("Disabled signing preserves reservation-only behaviour", async () => {
    const f = executorFixture();

    f.financial.enableSigning = false;

    const r = await f.execute();

    assert.equal(
        r.reason,
        "executor_payment_reserved"
    );

    assert.equal(f.signedCount(), 0);
    assert.equal(f.persisted(), null);
});

await test("Executor signing result excludes sensitive data", async () => {
    const f = executorFixture();
    const r = await f.execute();

    const serialized = JSON.stringify(r);

    assert.equal(
        serialized.includes(f.reservation.token),
        false
    );

    assert.equal(
        serialized.includes(
            f.persisted().signedTransaction
        ),
        false
    );

    assert.equal("reservation" in r, false);
    assert.equal("signedTransaction" in r, false);
    assert.equal("token" in r, false);
    assert.equal(Object.isFrozen(r), true);
});


// EXECUTOR BROADCAST INTEGRATION TESTS

function broadcastFixture(action = "reserve") {
    const f = executorFixture(action);

    const broadcasts = [];
    const acknowledgements = [];

    f.financial.enableBroadcast = true;
    f.financial.gasBudgetWei = "1000000000000000";

    Object.assign(f.provider, {
        async getTransactionReceipt(hash) {
            assert.equal(
                hash,
                f.persisted().txHash
            );

            f.calls.push("receipt-query");

            return null;
        },

        async getTransaction(hash) {
            assert.equal(
                hash,
                f.persisted().txHash
            );

            f.calls.push("transaction-query");

            return null;
        },

        async broadcastTransaction(bytes) {
            assert.ok(f.persisted());

            assert.equal(
                bytes,
                f.persisted().signedTransaction
            );

            f.calls.push("broadcast");
            broadcasts.push(bytes);

            return {
                hash: f.persisted().txHash
            };
        }
    });

    f.repository.recordBroadcastAcknowledgement =
        async (conn, reservation, evidence) => {
            assert.ok(conn);

            assert.deepEqual(
                reservation,
                f.reservation
            );

            assert.equal(
                evidence.txHash,
                f.persisted().txHash
            );

            assert.equal(
                evidence.paymentId,
                f.reservation.paymentId
            );

            f.calls.push("acknowledge");

            acknowledgements.push(evidence);

            const alreadyRecorded =
                f.persisted().status === "broadcast";

            f.persisted().status = "broadcast";

            return {
                attemptId: f.persisted().attemptId,
                paymentId: f.reservation.paymentId,
                txHash: f.persisted().txHash,
                status: "broadcast",
                alreadyRecorded
            };
        };

    return {
        ...f,
        broadcasts,
        acknowledgements
    };
}

await test("Executor signs persists and broadcasts payment", async () => {
    const f = broadcastFixture();

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_transaction_broadcast"
    );

    assert.equal(r.paymentId, "2");
    assert.equal(r.attemptId, "10");
    assert.equal(r.txHash, f.persisted().txHash);
    assert.equal(f.signedCount(), 1);
    assert.equal(f.broadcasts.length, 1);
    assert.equal(f.acknowledgements.length, 1);
});

await test("Broadcast follows durable persistence commit", async () => {
    const f = broadcastFixture();

    await f.execute();

    const persist = f.calls.indexOf("persist");
    const broadcast = f.calls.indexOf("broadcast");

    assert.ok(persist >= 0);
    assert.ok(broadcast > persist);

    const between =
        f.calls.slice(persist, broadcast);

    assert.ok(between.includes("commit"));
    assert.ok(between.includes("retrieve"));
    assert.ok(between.includes("renew"));
});

await test("Broadcast uses exact committed signed bytes", async () => {
    const f = broadcastFixture();

    await f.execute();

    assert.equal(
        f.broadcasts[0],
        f.persisted().signedTransaction
    );
});

await test("Broadcast acknowledgement follows submission", async () => {
    const f = broadcastFixture();

    await f.execute();

    assert.ok(
        f.calls.indexOf("acknowledge") >
        f.calls.indexOf("broadcast")
    );
});

await test("Recovered signed transaction broadcasts without signing again", async () => {
    const f = broadcastFixture("recover");

    const original = await f.seed();

    f.state.attemptId = "10";
    f.financial.signer = null;

    const r = await f.execute();

    assert.equal(r.action, "progress");
    assert.equal(r.txHash, original.txHash);
    assert.equal(f.signedCount(), 0);
    assert.equal(f.broadcasts.length, 1);

    assert.equal(
        f.broadcasts[0],
        original.signedTransaction
    );
});

await test("Broadcast disabled preserves signing-only mode", async () => {
    const f = broadcastFixture();

    f.financial.enableBroadcast = false;

    const r = await f.execute();

    assert.equal(
        r.reason,
        "executor_signed_transaction_persisted"
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.acknowledgements.length, 0);
});

await test("Broadcast without signing configuration rejected", async () => {
    const f = broadcastFixture();

    f.financial.enableSigning = false;

    await assert.rejects(
        f.execute(),
        /executor_invalid_broadcast_configuration/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Nonboolean broadcast switch rejected", async () => {
    const f = broadcastFixture();

    f.financial.enableBroadcast = "true";

    await assert.rejects(
        f.execute(),
        /executor_invalid_broadcast_configuration/
    );

    assert.equal(f.broadcasts.length, 0);
});

for (const budget of [
    undefined,
    null,
    "0",
    "-1",
    "1.5",
    "0100",
    100000
]) {
    await test(
        "Invalid broadcast budget rejected: " +
            String(budget),
        async () => {
            const f = broadcastFixture();

            f.financial.gasBudgetWei = budget;

            await assert.rejects(
                f.execute(),
                /executor_invalid_broadcast_gas_budget/
            );

            assert.equal(
                f.calls.includes("guarded-reserve"),
                false
            );

            assert.equal(f.broadcasts.length, 0);
        }
    );
}

await test("Missing acknowledgement repository rejected", async () => {
    const f = broadcastFixture();

    delete f.repository.recordBroadcastAcknowledgement;

    await assert.rejects(
        f.execute(),
        /executor_broadcast_repository_missing/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

for (const method of [
    "getTransaction",
    "getTransactionReceipt",
    "getTransactionCount",
    "getNetwork",
    "getBlock",
    "getCode",
    "getBalance",
    "call",
    "broadcastTransaction"
]) {
    await test(
        "Missing broadcast provider method rejected: " +
            method,
        async () => {
            const f = broadcastFixture();

            delete f.provider[method];

            await assert.rejects(
                f.execute(),
                /executor_broadcast_provider_missing/
            );

            assert.equal(
                f.calls.includes("guarded-reserve"),
                false
            );

            assert.equal(f.broadcasts.length, 0);
        }
    );
}

await test("Signing failure prevents broadcast", async () => {
    const f = broadcastFixture();

    f.signer.signTransaction =
        async () => {
            throw new Error("signing_failed");
        };

    await assert.rejects(
        f.execute(),
        /signing_failed/
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.persisted(), null);
});

await test("Persistence failure prevents broadcast", async () => {
    const f = broadcastFixture();

    f.repository.persistSignedTransaction =
        async () => {
            throw new Error("persistence_failed");
        };

    await assert.rejects(
        f.execute(),
        /persistence_failed/
    );

    assert.equal(f.broadcasts.length, 0);
});

await test("Uncertain signing commit prevents broadcast", async () => {
    const f = broadcastFixture();

    const original =
        f.repository.withTransaction;

    f.repository.withTransaction =
        async fn => {
            const r = await original(fn);

            if (r?.alreadyPersisted === false) {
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
        f.execute(),
        {
            code:
                "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
        }
    );

    assert.ok(f.persisted());
    assert.equal(f.broadcasts.length, 0);
});

await test("Lease renewal failure prevents broadcast", async () => {
    const f = broadcastFixture();

    const original =
        f.repository.renewSignerLease;

    let renewals = 0;

    f.repository.renewSignerLease =
        async (...args) => {
            renewals++;

            if (renewals === 2) {
                throw new Error("lease_lost");
            }

            return original(...args);
        };

    await assert.rejects(
        f.execute(),
        /lease_lost/
    );

    assert.ok(f.persisted());
    assert.equal(f.broadcasts.length, 0);
});

await test("Uncertain broadcast does not immediately resend", async () => {
    const f = broadcastFixture();

    f.provider.broadcastTransaction =
        async bytes => {
            f.broadcasts.push(bytes);

            throw new Error(
                "simulated_transport_failure"
            );
        };

    const r = await f.execute();

    assert.equal(r.action, "retry");
    assert.equal(r.reason, "broadcast_outcome_unknown");

    assert.equal(f.broadcasts.length, 1);
    assert.equal(f.signedCount(), 1);
    assert.equal(f.acknowledgements.length, 0);
    assert.ok(f.persisted());
});

await test("Uncertain acknowledgement does not immediately resend", async () => {
    const f = broadcastFixture();

    f.repository.recordBroadcastAcknowledgement =
        async () => {
            throw new Error(
                "simulated_acknowledgement_failure"
            );
        };

    const r = await f.execute();

    assert.equal(r.action, "retry");
    assert.equal(r.reason, "broadcast_acknowledgement_outcome_unknown");

    assert.equal(f.broadcasts.length, 1);
    assert.equal(f.signedCount(), 1);
    assert.ok(f.persisted());
});

await test("Active worker lease prevents broadcast", async () => {
    const f = broadcastFixture("wait");

    const r = await f.execute();

    assert.equal(r.action, "wait");
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Blocked execution state prevents broadcast", async () => {
    const f = broadcastFixture("blocked");

    const r = await f.execute();

    assert.equal(r.action, "blocked");
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Broadcast result excludes private transaction data", async () => {
    const f = broadcastFixture();

    const r = await f.execute();

    const serialized = JSON.stringify(r);

    assert.equal(
        serialized.includes(f.reservation.token),
        false
    );

    assert.equal(
        serialized.includes(
            f.persisted().signedTransaction
        ),
        false
    );

    assert.equal("reservation" in r, false);
    assert.equal("signedTransaction" in r, false);
    assert.equal("token" in r, false);
    assert.equal(Object.isFrozen(r), true);
});


// EXECUTOR BLOCKCHAIN RECOVERY TESTS

async function blockchainRecoveryFixture(status = "broadcast") {
    const f = broadcastFixture("recover");

    const original = await f.seed(status);

    f.state.attemptId = "10";
    f.financial.signer = null;

    const transaction = {
        hash: original.txHash,
        from: f.reservation.signerAddress,
        nonce: Number(f.reservation.nonce),
        chainId: BigInt(f.reservation.chainId),
        blockNumber: null,
        blockHash: null
    };

    const receipt = {
        hash: original.txHash,
        from: f.reservation.signerAddress,
        blockNumber: 100,
        blockHash: "0x" + "ab".repeat(32),
        status: 1
    };

    return {
        ...f,
        original,
        transaction,
        receipt
    };
}

await test("Known pending transaction prevents rebroadcast", async () => {
    const f = await blockchainRecoveryFixture();

    f.provider.getTransaction =
        async () => f.transaction;

    const r = await f.execute();

    assert.equal(r.action, "wait");
    assert.equal(r.txHash, f.original.txHash);
    assert.equal(f.signedCount(), 0);
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.acknowledgements.length, 0);
});

await test("Already-mined transaction enters receipt verification", async () => {
    const f = await blockchainRecoveryFixture();

    f.provider.getTransactionReceipt =
        async () => f.receipt;

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_receipt_verification_required"
    );

    assert.equal(r.txHash, f.original.txHash);
    assert.equal(f.signedCount(), 0);
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.acknowledgements.length, 0);
});

await test("Mined signed transaction recovered without rebroadcast", async () => {
    const f = await blockchainRecoveryFixture("signed");

    f.provider.getTransactionReceipt =
        async () => f.receipt;

    const r = await f.execute();

    assert.equal(
        r.reason,
        "executor_receipt_verification_required"
    );

    assert.equal(f.signedCount(), 0);
    assert.equal(f.broadcasts.length, 0);
});

await test("Confirmed transaction enters receipt verification", async () => {
    const f = await blockchainRecoveryFixture("confirmed");

    f.provider.getTransactionReceipt =
        async () => f.receipt;

    const r = await f.execute();

    assert.equal(
        r.reason,
        "executor_receipt_verification_required"
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Reverted transaction cannot trigger another broadcast", async () => {
    const f = await blockchainRecoveryFixture();

    f.receipt.status = 0;

    f.provider.getTransactionReceipt =
        async () => f.receipt;

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_receipt_verification_required"
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Noncanonical receipt prevents rebroadcast", async () => {
    const f = await blockchainRecoveryFixture();

    f.receipt.blockHash =
        "0x" + "cd".repeat(32);

    f.provider.getTransactionReceipt =
        async () => f.receipt;

    const r = await f.execute();

    assert.equal(r.action, "wait");
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Consumed nonce prevents recovered transaction broadcast", async () => {
    const f = await blockchainRecoveryFixture();

    f.provider.getTransactionCount =
        async () => 7;

    const r = await f.execute();

    assert.equal(r.action, "blocked");
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Receipt query failure prevents broadcast", async () => {
    const f = await blockchainRecoveryFixture();

    f.provider.getTransactionReceipt =
        async () => {
            throw new Error("receipt_query_failed");
        };

    await assert.rejects(
        f.execute(),
        /receipt_query_failed/
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Transaction query failure prevents broadcast", async () => {
    const f = await blockchainRecoveryFixture();

    f.provider.getTransaction =
        async () => {
            throw new Error("transaction_query_failed");
        };

    await assert.rejects(
        f.execute(),
        /transaction_query_failed/
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Transaction mined during funding checks prevents broadcast", async () => {
    const f = await blockchainRecoveryFixture();

    let receiptQueries = 0;

    f.provider.getTransactionReceipt =
        async () => {
            receiptQueries++;

            return receiptQueries === 1
                ? null
                : f.receipt;
        };

    const r = await f.execute();

    assert.equal(
        r.reason,
        "executor_receipt_verification_required"
    );

    assert.ok(receiptQueries >= 2);
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});


// EXECUTOR RECEIPT INTEGRATION TESTS

async function finalizedReceiptFixture(
    status = "broadcast"
) {
    const f = await blockchainRecoveryFixture(status);

    const {
        Interface: ReceiptInterface,
        Transaction: ReceiptTransaction
    } = await import("ethers");

    const receiptAbi = new ReceiptInterface([
        "function releaseFromAuthor(address author, address recipient, uint256 amount, string reason)",
        "event Released(address indexed author, address indexed recipient, uint256 amount, string reason)"
    ]);

    const transaction = ReceiptTransaction.from(
        f.original.signedTransaction
    );

    const decoded = receiptAbi.decodeFunctionData(
        "releaseFromAuthor",
        transaction.data
    );

    const [
        paymentAuthor,
        paymentRecipient,
        paymentAmount,
        paymentReason
    ] = decoded;

    const canonicalHash =
        "0x" + "ab".repeat(32);

    const finalizedHash =
        "0x" + "cd".repeat(32);

    const wrongHash =
        "0x" + "ff".repeat(32);

    const receiptState = {
        finalizedNumber: 120,
        missingFinalized: false,
        canonicalHash,
        anchorHash: finalizedHash,
        receiptCalls: 0,
        canonicalCalls: 0,
        receiptChange: null
    };

    function makeEvent(
        eventAuthor = paymentAuthor,
        eventRecipient = paymentRecipient,
        eventAmount = paymentAmount,
        eventReason = paymentReason
    ) {
        const event = receiptAbi.encodeEventLog(
            receiptAbi.getEvent("Released"),
            [
                eventAuthor,
                eventRecipient,
                eventAmount,
                eventReason
            ]
        );

        return {
            address: transaction.to,
            topics: [...event.topics],
            data: event.data,
            transactionHash: f.original.txHash,
            blockHash: canonicalHash,
            blockNumber: 100,
            index: 0,
            removed: false
        };
    }

    Object.assign(f.receipt, {
        to: transaction.to,
        gasUsed: 44434n,
        gasPrice: 971508417n,
        logs: [makeEvent()]
    });

    f.financial.enableReceiptVerification = true;

    f.provider.getTransactionReceipt =
        async hash => {
            assert.equal(hash, f.original.txHash);

            receiptState.receiptCalls++;

            const copy = structuredClone(f.receipt);

            if (receiptState.receiptChange) {
                receiptState.receiptChange(
                    copy,
                    receiptState.receiptCalls
                );
            }

            return copy;
        };

    f.provider.getBlock = async tag => {
        if (tag === "finalized") {
            if (receiptState.missingFinalized) {
                return null;
            }

            return {
                number: receiptState.finalizedNumber,
                hash: finalizedHash
            };
        }

        if (tag === 100) {
            receiptState.canonicalCalls++;

            return {
                number: 100,
                hash: receiptState.canonicalHash
            };
        }

        if (tag === receiptState.finalizedNumber) {
            return {
                number: receiptState.finalizedNumber,
                hash: receiptState.anchorHash
            };
        }

        throw new Error(
            "Unexpected block request: " + tag
        );
    };

    return {
        ...f,
        receiptState,
        makeEvent,
        paymentAuthor,
        paymentRecipient,
        paymentAmount,
        paymentReason,
        canonicalHash,
        finalizedHash,
        wrongHash
    };
}

async function assertReceiptOutcome(
    f,
    action,
    reason = null
) {
    const r = await f.execute();

    assert.equal(r.action, action);

    if (reason !== null) {
        assert.equal(r.reason, reason);
    }

    assert.equal(f.signedCount(), 0);
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.acknowledgements.length, 0);

    return r;
}

await test("Executor independently verifies finalized payment", async () => {
    const f = await finalizedReceiptFixture();

    const r = await assertReceiptOutcome(
        f,
        "progress",
        "executor_receipt_finalized"
    );

    assert.equal(r.contractId, "6");
    assert.equal(r.obligationId, "1");
    assert.equal(r.paymentId, "2");
    assert.equal(r.attemptId, "10");
    assert.equal(r.txHash, f.original.txHash);

    assert.equal(
        r.amountWei,
        f.paymentAmount.toString()
    );

    assert.equal(r.blockNumber, 100);
    assert.equal(r.blockHash, f.canonicalHash);
    assert.equal(r.finalizedBlockNumber, 120);

    assert.equal(
        r.finalizedBlockHash,
        f.finalizedHash
    );

    assert.equal(
        r.gasCostWei,
        "43168005000978"
    );

    assert.ok(
        f.receiptState.receiptCalls >= 3
    );
});

for (const status of ["signed", "confirmed"]) {
    await test(
        "Finalized receipt recovered from status: " +
            status,
        async () => {
            const f =
                await finalizedReceiptFixture(status);

            await assertReceiptOutcome(
                f,
                "progress",
                "executor_receipt_finalized"
            );
        }
    );
}

await test("Nonfinalized payment waits", async () => {
    const f = await finalizedReceiptFixture();

    f.receiptState.finalizedNumber = 90;

    await assertReceiptOutcome(f, "wait");
});

await test("Unavailable finalized block waits", async () => {
    const f = await finalizedReceiptFixture();

    f.receiptState.missingFinalized = true;

    await assertReceiptOutcome(f, "wait");
});

await test("Reverted payment blocked by receipt verifier", async () => {
    const f = await finalizedReceiptFixture();

    f.receipt.status = 0;

    await assertReceiptOutcome(f, "blocked");
});

await test("Noncanonical payment cannot advance settlement", async () => {
    const f = await finalizedReceiptFixture();

    f.receiptState.canonicalHash = f.wrongHash;

    await assertReceiptOutcome(f, "wait");
});

await test("Incorrect released amount blocks settlement", async () => {
    const f = await finalizedReceiptFixture();

    f.receipt.logs = [
        f.makeEvent(
            f.paymentAuthor,
            f.paymentRecipient,
            f.paymentAmount + 1n,
            f.paymentReason
        )
    ];

    await assertReceiptOutcome(f, "blocked");
});

await test("Incorrect released recipient blocks settlement", async () => {
    const f = await finalizedReceiptFixture();

    f.receipt.logs = [
        f.makeEvent(
            f.paymentAuthor,
            "0x" + "99".repeat(20),
            f.paymentAmount,
            f.paymentReason
        )
    ];

    await assertReceiptOutcome(f, "blocked");
});

await test("Incorrect released author blocks settlement", async () => {
    const f = await finalizedReceiptFixture();

    f.receipt.logs = [
        f.makeEvent(
            "0x" + "99".repeat(20),
            f.paymentRecipient,
            f.paymentAmount,
            f.paymentReason
        )
    ];

    await assertReceiptOutcome(f, "blocked");
});

await test("Incorrect payment reason blocks settlement", async () => {
    const f = await finalizedReceiptFixture();

    f.receipt.logs = [
        f.makeEvent(
            f.paymentAuthor,
            f.paymentRecipient,
            f.paymentAmount,
            "incorrect_payment_reason"
        )
    ];

    await assertReceiptOutcome(f, "blocked");
});

await test("Missing release event blocks settlement", async () => {
    const f = await finalizedReceiptFixture();

    f.receipt.logs = [];

    await assertReceiptOutcome(f, "blocked");
});

await test("Duplicate release events block settlement", async () => {
    const f = await finalizedReceiptFixture();

    f.receipt.logs.push({
        ...f.makeEvent(),
        index: 1
    });

    await assertReceiptOutcome(f, "blocked");
});

for (const [name, mutate] of [
    [
        "missing gas consumption",
        f => delete f.receipt.gasUsed
    ],
    [
        "missing gas price",
        f => delete f.receipt.gasPrice
    ],
    [
        "zero gas consumption",
        f => f.receipt.gasUsed = 0n
    ],
    [
        "excessive gas consumption",
        f => f.receipt.gasUsed = 999999999n
    ],
    [
        "excessive gas price",
        f => f.receipt.gasPrice = 999999999999n
    ]
]) {
    await test(
        "Executor rejects " + name,
        async () => {
            const f = await finalizedReceiptFixture();

            mutate(f);

            const expectedReason =
                name === "excessive gas consumption" ||
                name === "excessive gas price"
                    ? "receipt_gas_limit_exceeded"
                    : "invalid_receipt_gas_evidence";

            await assertReceiptOutcome(
                f,
                "blocked",
                expectedReason
            );
        }
    );
}

await test("Changed finality anchor prevents payment advancement", async () => {
    const f = await finalizedReceiptFixture();

    f.receiptState.anchorHash = f.wrongHash;

    const r = await f.execute();

    assert.ok(
        ["wait", "blocked"].includes(r.action)
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Changed receipt during verification prevents advancement", async () => {
    const f = await finalizedReceiptFixture();

    f.receiptState.receiptChange =
        (receipt, calls) => {
            if (calls >= 3) {
                receipt.gasUsed += 1n;
            }
        };

    const r = await f.execute();

    assert.ok(
        ["wait", "blocked"].includes(r.action)
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Receipt verification RPC failure stops executor", async () => {
    const f = await finalizedReceiptFixture();

    const original = f.provider.getBlock;

    f.provider.getBlock = async tag => {
        if (tag === "finalized") {
            throw new Error("finality_rpc_failure");
        }

        return original(tag);
    };

    await assert.rejects(
        f.execute(),
        /finality_rpc_failure/
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Receipt verification requires broadcast configuration", async () => {
    const f = await finalizedReceiptFixture();

    f.financial.enableBroadcast = false;

    await assert.rejects(
        f.execute(),
        /executor_invalid_receipt_configuration/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Nonboolean receipt configuration rejected", async () => {
    const f = await finalizedReceiptFixture();

    f.financial.enableReceiptVerification = "true";

    await assert.rejects(
        f.execute(),
        /executor_invalid_receipt_configuration/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Disabled receipt verification preserves previous boundary", async () => {
    const f = await finalizedReceiptFixture();

    f.financial.enableReceiptVerification = false;

    await assertReceiptOutcome(
        f,
        "progress",
        "executor_receipt_verification_required"
    );
});

await test("Finalized receipt result excludes sensitive data", async () => {
    const f = await finalizedReceiptFixture();

    const r = await assertReceiptOutcome(
        f,
        "progress",
        "executor_receipt_finalized"
    );

    const serialized = JSON.stringify(r);

    assert.equal(
        serialized.includes(f.reservation.token),
        false
    );

    assert.equal(
        serialized.includes(
            f.original.signedTransaction
        ),
        false
    );

    assert.equal("reservation" in r, false);
    assert.equal("signedTransaction" in r, false);
    assert.equal("token" in r, false);
    assert.equal(Object.isFrozen(r), true);
});


// EXECUTOR LEDGER COMPLETION TESTS

async function ledgerCompletionFixture() {
    const f = await finalizedReceiptFixture();

    const completions = [];

    f.financial.enableLedgerCompletion = true;

    f.repository.completeFinalizedPayment =
        async (conn, reservation, evidence) => {
            assert.ok(conn);

            assert.deepEqual(
                reservation,
                f.reservation
            );

            assert.equal(
                evidence.action,
                "finalized"
            );

            assert.equal(
                evidence.reason,
                "settlement_receipt_verified"
            );

            assert.equal(evidence.receiptStatus, 1);

            assert.equal(
                evidence.txHash,
                f.original.txHash
            );

            assert.equal(
                evidence.amountWei,
                f.paymentAmount.toString()
            );

            assert.equal(
                evidence.paymentReason,
                f.paymentReason
            );

            assert.equal(
                evidence.finalizedBlockNumber,
                120
            );

            assert.equal(
                evidence.finalizedBlockHash,
                f.finalizedHash
            );

            assert.equal(
                evidence.gasCostWei,
                "43168005000978"
            );

            assert.ok(
                f.receiptState.receiptCalls >= 3
            );

            f.calls.push("ledger-completion");

            completions.push({
                reservation,
                evidence
            });

            return {
                status: "paid",
                contractId: reservation.contractId,
                obligationId: reservation.obligationId,
                paymentId: reservation.paymentId,
                attemptId: f.original.attemptId,
                ledgerTransactionId: "37",
                txHash: evidence.txHash,
                amountWei: evidence.amountWei,
                gasCostWei: evidence.gasCostWei,
                signerReleased: true
            };
        };

    return {
        ...f,
        completions
    };
}

await test("Finalized payment reaches atomic ledger completion", async () => {
    const f = await ledgerCompletionFixture();

    const r = await assertReceiptOutcome(
        f,
        "progress",
        "executor_payment_completed"
    );

    assert.equal(f.completions.length, 1);
    assert.equal(r.contractId, "6");
    assert.equal(r.obligationId, "1");
    assert.equal(r.paymentId, "2");
    assert.equal(r.attemptId, "10");
    assert.equal(r.ledgerTransactionId, "37");
    assert.equal(r.txHash, f.original.txHash);
    assert.equal(r.signerReleased, true);

    assert.equal(
        r.amountWei,
        f.paymentAmount.toString()
    );

    assert.equal(
        r.gasCostWei,
        "43168005000978"
    );

    assert.equal(r.finalizedBlockNumber, 120);

    assert.equal(
        r.finalizedBlockHash,
        f.finalizedHash
    );
});

await test("Ledger completion runs inside repository transaction", async () => {
    const f = await ledgerCompletionFixture();

    const original = f.repository.withTransaction;

    let transactionActive = false;

    f.repository.withTransaction =
        async fn => original(async conn => {
            assert.equal(transactionActive, false);

            transactionActive = true;

            try {
                return await fn(conn);
            } finally {
                transactionActive = false;
            }
        });

    const complete =
        f.repository.completeFinalizedPayment;

    f.repository.completeFinalizedPayment =
        async (...args) => {
            assert.equal(transactionActive, true);
            return complete(...args);
        };

    const getReceipt =
        f.provider.getTransactionReceipt;

    f.provider.getTransactionReceipt =
        async (...args) => {
            assert.equal(transactionActive, false);
            return getReceipt(...args);
        };

    await assertReceiptOutcome(
        f,
        "progress",
        "executor_payment_completed"
    );

    assert.equal(transactionActive, false);
    assert.equal(f.completions.length, 1);
});

await test("Verification-only mode does not write ledger", async () => {
    const f = await ledgerCompletionFixture();

    f.financial.enableLedgerCompletion = false;

    await assertReceiptOutcome(
        f,
        "progress",
        "executor_receipt_finalized"
    );

    assert.equal(f.completions.length, 0);
});

for (const [name, mutate, action] of [
    [
        "nonfinalized receipt",
        f => f.receiptState.finalizedNumber = 90,
        "wait"
    ],
    [
        "missing finality",
        f => f.receiptState.missingFinalized = true,
        "wait"
    ],
    [
        "reverted transaction",
        f => f.receipt.status = 0,
        "blocked"
    ],
    [
        "noncanonical receipt",
        f => f.receiptState.canonicalHash = f.wrongHash,
        "wait"
    ],
    [
        "missing release event",
        f => f.receipt.logs = [],
        "blocked"
    ],
    [
        "invalid gas evidence",
        f => delete f.receipt.gasUsed,
        "blocked"
    ],
    [
        "incorrect payment amount",
        f => f.receipt.logs = [
            f.makeEvent(
                f.paymentAuthor,
                f.paymentRecipient,
                f.paymentAmount + 1n,
                f.paymentReason
            )
        ],
        "blocked"
    ]
]) {
    await test(
        "Ledger completion prevented by " + name,
        async () => {
            const f = await ledgerCompletionFixture();

            mutate(f);

            await assertReceiptOutcome(f, action);

            assert.equal(f.completions.length, 0);
        }
    );
}

await test("Ledger completion requires receipt verification", async () => {
    const f = await ledgerCompletionFixture();

    f.financial.enableReceiptVerification = false;

    await assert.rejects(
        f.execute(),
        /executor_invalid_ledger_configuration/
    );

    assert.equal(f.completions.length, 0);

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Nonboolean ledger configuration rejected", async () => {
    const f = await ledgerCompletionFixture();

    f.financial.enableLedgerCompletion = "true";

    await assert.rejects(
        f.execute(),
        /executor_invalid_ledger_configuration/
    );

    assert.equal(f.completions.length, 0);
});

await test("Missing completion dependency rejected", async () => {
    const f = await ledgerCompletionFixture();

    delete f.repository.completeFinalizedPayment;

    await assert.rejects(
        f.execute(),
        /executor_missing_payment_completion/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Ledger database failure prevents completion result", async () => {
    const f = await ledgerCompletionFixture();

    f.repository.completeFinalizedPayment =
        async () => {
            throw new Error("ledger_database_failure");
        };

    await assert.rejects(
        f.execute(),
        /ledger_database_failure/
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Lost ownership prevents ledger completion", async () => {
    const f = await ledgerCompletionFixture();

    f.repository.completeFinalizedPayment =
        async () => {
            throw new Error("signer_ownership_lost");
        };

    await assert.rejects(
        f.execute(),
        /signer_ownership_lost/
    );

    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Uncertain ledger commit stops executor", async () => {
    const f = await ledgerCompletionFixture();

    const original = f.repository.withTransaction;

    f.repository.withTransaction =
        async fn => {
            const r = await original(fn);

            if (r?.status === "paid") {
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
        f.execute(),
        error =>
            error.code ===
            "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
    );

    assert.equal(f.completions.length, 1);
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

for (const [field, value] of [
    ["status", "executing"],
    ["contractId", "999"],
    ["obligationId", "999"],
    ["paymentId", "999"],
    ["attemptId", "999"],
    ["txHash", "0x" + "ff".repeat(32)],
    ["amountWei", "1"],
    ["gasCostWei", "1"],
    ["signerReleased", false],
    ["ledgerTransactionId", null],
    ["ledgerTransactionId", "0"],
    ["ledgerTransactionId", "037"],
    ["ledgerTransactionId", 37]
]) {
    await test(
        "Inconsistent completion result rejected: " +
            field + "=" + String(value),
        async () => {
            const f = await ledgerCompletionFixture();

            const complete =
                f.repository.completeFinalizedPayment;

            f.repository.completeFinalizedPayment =
                async (...args) => ({
                    ...await complete(...args),
                    [field]: value
                });

            await assert.rejects(
                f.execute(),
                /executor_payment_completion_mismatch/
            );

            assert.equal(f.broadcasts.length, 0);
            assert.equal(f.signedCount(), 0);
        }
    );
}

await test("Null completion result rejected", async () => {
    const f = await ledgerCompletionFixture();

    f.repository.completeFinalizedPayment =
        async () => null;

    await assert.rejects(
        f.execute(),
        /executor_payment_completion_mismatch/
    );
});

await test("Payment completion result excludes private data", async () => {
    const f = await ledgerCompletionFixture();

    const r = await assertReceiptOutcome(
        f,
        "progress",
        "executor_payment_completed"
    );

    const serialized = JSON.stringify(r);

    assert.equal(
        serialized.includes(f.reservation.token),
        false
    );

    assert.equal(
        serialized.includes(
            f.original.signedTransaction
        ),
        false
    );

    assert.equal("reservation" in r, false);
    assert.equal("signedTransaction" in r, false);
    assert.equal("token" in r, false);
    assert.equal(Object.isFrozen(r), true);
});


// EXECUTOR COMPLETION RECOVERY TESTS

async function completionRecoveryFixture(
    action = "completed"
) {
    const f = await ledgerCompletionFixture();

    const recoveries = [];

    f.financial.enableCompletionRecovery = true;

    const originalTransaction =
        f.repository.withTransaction;

    f.repository.withTransaction =
        async fn => {
            const r = await originalTransaction(fn);

            if (r?.status === "paid") {
                const error = new Error(
                    "settlement_commit_outcome_unknown"
                );

                error.code =
                    "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN";

                throw error;
            }

            return r;
        };

    f.repository.reconcilePaymentCompletion =
        async (conn, reservation, evidence) => {
            assert.ok(conn);

            assert.deepEqual(
                reservation,
                f.reservation
            );

            assert.equal(f.completions.length, 1);

            assert.deepEqual(
                evidence,
                f.completions[0].evidence
            );

            f.calls.push("completion-recovery");

            recoveries.push({
                reservation,
                evidence
            });

            const identity = {
                contractId: reservation.contractId,
                obligationId: reservation.obligationId,
                paymentId: reservation.paymentId,
                attemptId: f.original.attemptId,
                txHash: evidence.txHash
            };

            switch (action) {
                case "completed":
                    return {
                        action: "completed",
                        reason:
                            "payment_completion_already_committed",
                        ...identity,
                        ledgerTransactionId: "37"
                    };

                case "incomplete":
                    return {
                        action: "incomplete",
                        reason:
                            "payment_completion_not_committed",
                        ...identity,
                        requiresFreshReceiptVerification: true,
                        requiresSignerLease: true
                    };

                case "blocked":
                    return {
                        action: "blocked",
                        reason:
                            "recovery_payment_state_inconsistent",
                        contractId: reservation.contractId,
                        paymentId: reservation.paymentId
                    };

                default:
                    throw new Error(
                        "Unexpected recovery fixture action"
                    );
            }
        };

    return {
        ...f,
        recoveries
    };
}

await test("Uncertain committed payment recovered without repayment", async () => {
    const f = await completionRecoveryFixture();

    const r = await assertReceiptOutcome(
        f,
        "progress",
        "executor_payment_completion_recovered"
    );

    assert.equal(f.completions.length, 1);
    assert.equal(f.recoveries.length, 1);

    assert.equal(r.contractId, "6");
    assert.equal(r.obligationId, "1");
    assert.equal(r.paymentId, "2");
    assert.equal(r.attemptId, "10");
    assert.equal(r.ledgerTransactionId, "37");
    assert.equal(r.txHash, f.original.txHash);
    assert.equal(r.signerReleased, true);

    assert.equal(
        r.amountWei,
        f.paymentAmount.toString()
    );

    assert.equal(
        r.gasCostWei,
        "43168005000978"
    );

    assert.equal(r.finalizedBlockNumber, 120);

    assert.equal(
        r.finalizedBlockHash,
        f.finalizedHash
    );
});

await test("Recovery uses a separate database transaction", async () => {
    const f = await completionRecoveryFixture();

    const original = f.repository.withTransaction;

    let activeTransaction = null;
    let transactionNumber = 0;
    let completionTransaction = null;
    let recoveryTransaction = null;

    f.repository.withTransaction =
        async fn => {
            assert.equal(activeTransaction, null);

            activeTransaction = ++transactionNumber;

            try {
                return await original(fn);
            } finally {
                activeTransaction = null;
            }
        };

    const complete =
        f.repository.completeFinalizedPayment;

    f.repository.completeFinalizedPayment =
        async (...args) => {
            assert.notEqual(activeTransaction, null);

            completionTransaction = activeTransaction;

            return complete(...args);
        };

    const recover =
        f.repository.reconcilePaymentCompletion;

    f.repository.reconcilePaymentCompletion =
        async (...args) => {
            assert.notEqual(activeTransaction, null);

            recoveryTransaction = activeTransaction;

            return recover(...args);
        };

    await assertReceiptOutcome(
        f,
        "progress",
        "executor_payment_completion_recovered"
    );

    assert.notEqual(completionTransaction, null);
    assert.notEqual(recoveryTransaction, null);

    assert.ok(
        recoveryTransaction > completionTransaction
    );

    assert.equal(activeTransaction, null);
});

await test("Uncommitted payment requires later verification and ownership", async () => {
    const f =
        await completionRecoveryFixture("incomplete");

    const r = await assertReceiptOutcome(
        f,
        "retry",
        "executor_payment_completion_not_committed"
    );

    assert.equal(
        r.requiresFreshReceiptVerification,
        true
    );

    assert.equal(r.requiresSignerLease, true);

    assert.equal(f.completions.length, 1);
    assert.equal(f.recoveries.length, 1);

    assert.equal("ledgerTransactionId" in r, false);
    assert.notEqual(r.signerReleased, true);
});

await test("Inconsistent durable payment state blocks execution", async () => {
    const f =
        await completionRecoveryFixture("blocked");

    const r = await assertReceiptOutcome(
        f,
        "blocked",
        "recovery_payment_state_inconsistent"
    );

    assert.equal(f.completions.length, 1);
    assert.equal(f.recoveries.length, 1);
    assert.equal("ledgerTransactionId" in r, false);
});

await test("Disabled recovery preserves uncertain commit error", async () => {
    const f = await completionRecoveryFixture();

    f.financial.enableCompletionRecovery = false;

    await assert.rejects(
        f.execute(),
        error =>
            error.code ===
            "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
    );

    assert.equal(f.completions.length, 1);
    assert.equal(f.recoveries.length, 0);
    assert.equal(f.broadcasts.length, 0);
});

await test("Ordinary database failure does not trigger recovery", async () => {
    const f = await completionRecoveryFixture();

    f.repository.completeFinalizedPayment =
        async () => {
            throw new Error("ordinary_database_failure");
        };

    await assert.rejects(
        f.execute(),
        /ordinary_database_failure/
    );

    assert.equal(f.recoveries.length, 0);
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Recovery database failure stops execution", async () => {
    const f = await completionRecoveryFixture();

    f.repository.reconcilePaymentCompletion =
        async () => {
            throw new Error("recovery_database_failure");
        };

    await assert.rejects(
        f.execute(),
        /recovery_database_failure/
    );

    assert.equal(f.completions.length, 1);
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);
});

await test("Uncertain recovery transaction stops execution", async () => {
    const f = await completionRecoveryFixture();

    const original = f.repository.withTransaction;

    f.repository.withTransaction =
        async fn => {
            const r = await original(fn);

            if (r?.action === "completed") {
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
        f.execute(),
        error =>
            error.code ===
            "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
    );

    assert.equal(f.completions.length, 1);
    assert.equal(f.recoveries.length, 1);
    assert.equal(f.broadcasts.length, 0);
});

await test("Recovery requires ledger completion configuration", async () => {
    const f = await completionRecoveryFixture();

    f.financial.enableLedgerCompletion = false;

    await assert.rejects(
        f.execute(),
        /executor_invalid_completion_recovery_configuration/
    );

    assert.equal(f.completions.length, 0);
    assert.equal(f.recoveries.length, 0);

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Nonboolean recovery configuration rejected", async () => {
    const f = await completionRecoveryFixture();

    f.financial.enableCompletionRecovery = "true";

    await assert.rejects(
        f.execute(),
        /executor_invalid_completion_recovery_configuration/
    );

    assert.equal(f.completions.length, 0);
    assert.equal(f.recoveries.length, 0);
});

await test("Missing recovery repository dependency rejected", async () => {
    const f = await completionRecoveryFixture();

    delete f.repository.reconcilePaymentCompletion;

    await assert.rejects(
        f.execute(),
        /executor_missing_completion_recovery/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

for (const [field, value] of [
    ["contractId", "999"],
    ["obligationId", "999"],
    ["paymentId", "999"],
    ["attemptId", "999"],
    ["txHash", "0x" + "ff".repeat(32)],
    ["reason", "incorrect_recovery_reason"],
    ["action", null]
]) {
    await test(
        "Inconsistent recovery identity rejected: " +
            field,
        async () => {
            const f = await completionRecoveryFixture();

            const recover =
                f.repository.reconcilePaymentCompletion;

            f.repository.reconcilePaymentCompletion =
                async (...args) => ({
                    ...await recover(...args),
                    [field]: value
                });

            await assert.rejects(
                f.execute(),
                /executor_completion_recovery_mismatch/
            );

            assert.equal(f.completions.length, 1);
            assert.equal(f.recoveries.length, 1);
            assert.equal(f.broadcasts.length, 0);
            assert.equal(f.signedCount(), 0);
        }
    );
}

for (const value of [null, "0", "037", 37]) {
    await test(
        "Invalid recovered ledger ID rejected: " +
            String(value),
        async () => {
            const f = await completionRecoveryFixture();

            const recover =
                f.repository.reconcilePaymentCompletion;

            f.repository.reconcilePaymentCompletion =
                async (...args) => ({
                    ...await recover(...args),
                    ledgerTransactionId: value
                });

            await assert.rejects(
                f.execute(),
                /executor_payment_completion_mismatch/
            );

            assert.equal(f.broadcasts.length, 0);
            assert.equal(f.signedCount(), 0);
        }
    );
}

for (const field of [
    "requiresFreshReceiptVerification",
    "requiresSignerLease"
]) {
    await test(
        "Incomplete recovery requires " + field,
        async () => {
            const f =
                await completionRecoveryFixture(
                    "incomplete"
                );

            const recover =
                f.repository.reconcilePaymentCompletion;

            f.repository.reconcilePaymentCompletion =
                async (...args) => ({
                    ...await recover(...args),
                    [field]: false
                });

            await assert.rejects(
                f.execute(),
                /executor_completion_recovery_mismatch/
            );

            assert.equal(f.completions.length, 1);
            assert.equal(f.broadcasts.length, 0);
        }
    );
}

await test("Null recovery response rejected", async () => {
    const f = await completionRecoveryFixture();

    f.repository.reconcilePaymentCompletion =
        async () => null;

    await assert.rejects(
        f.execute(),
        /executor_completion_recovery_mismatch/
    );
});

await test("Unknown recovery action rejected", async () => {
    const f = await completionRecoveryFixture();

    const recover =
        f.repository.reconcilePaymentCompletion;

    f.repository.reconcilePaymentCompletion =
        async (...args) => ({
            ...await recover(...args),
            action: "unknown"
        });

    await assert.rejects(
        f.execute(),
        /executor_unknown_completion_recovery_action/
    );
});

await test("Normal confirmed completion bypasses recovery", async () => {
    const f = await ledgerCompletionFixture();

    let recoveryCalls = 0;

    f.financial.enableCompletionRecovery = true;

    f.repository.reconcilePaymentCompletion =
        async () => {
            recoveryCalls++;

            throw new Error("unexpected_recovery");
        };

    await assertReceiptOutcome(
        f,
        "progress",
        "executor_payment_completed"
    );

    assert.equal(f.completions.length, 1);
    assert.equal(recoveryCalls, 0);
});

await test("Recovered completion result excludes sensitive data", async () => {
    const f = await completionRecoveryFixture();

    const r = await assertReceiptOutcome(
        f,
        "progress",
        "executor_payment_completion_recovered"
    );

    const serialized = JSON.stringify(r);

    assert.equal(
        serialized.includes(f.reservation.token),
        false
    );

    assert.equal(
        serialized.includes(
            f.original.signedTransaction
        ),
        false
    );

    assert.equal("reservation" in r, false);
    assert.equal("signedTransaction" in r, false);
    assert.equal("token" in r, false);
    assert.equal(Object.isFrozen(r), true);
});


// EXECUTOR LEASE INTEGRATION TESTS

function enableLeaseFixture(f) {
    const relinquishments = [];

    f.financial.enableLeaseRelinquishment = true;

    f.repository.relinquishSignerLease =
        async (conn, reservation) => {
            assert.ok(conn);

            assert.deepEqual(
                reservation,
                f.reservation
            );

            f.calls.push("lease-relinquishment");

            relinquishments.push({
                ...reservation
            });

            return {
                action: "relinquished",
                reason:
                    "signer_worker_lease_relinquished",
                contractId: reservation.contractId,
                obligationId: reservation.obligationId,
                paymentId: reservation.paymentId,
                chainId: reservation.chainId,
                signerAddress: reservation.signerAddress,
                nonce: reservation.nonce,
                reservationPreserved: true
            };
        };

    return {
        ...f,
        relinquishments
    };
}

function assertLeaseRelinquished(f, r) {
    assert.equal(f.relinquishments.length, 1);
    assert.equal(r.workerLeaseRelinquished, true);
    assert.equal(r.reservationPreserved, true);
    assert.equal(Object.isFrozen(r), true);
}

function assertLeaseRetained(f, r) {
    assert.equal(f.relinquishments.length, 0);
    assert.notEqual(r.workerLeaseRelinquished, true);
}

await test("Reservation-only execution relinquishes worker lease", async () => {
    const f = enableLeaseFixture(executorFixture());

    f.financial.enableSigning = false;

    const r = await f.execute();

    assert.equal(r.action, "progress");
    assert.equal(r.reason, "executor_payment_reserved");
    assert.equal(f.signedCount(), 0);

    assertLeaseRelinquished(f, r);
});

await test("Durable signing relinquishes worker lease", async () => {
    const f = enableLeaseFixture(executorFixture());

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_signed_transaction_persisted"
    );

    assert.equal(f.signedCount(), 1);
    assert.ok(f.persisted());

    assertLeaseRelinquished(f, r);
});

await test("Acknowledged broadcast relinquishes worker lease", async () => {
    const f = enableLeaseFixture(broadcastFixture());

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_transaction_broadcast"
    );

    assert.equal(f.broadcasts.length, 1);
    assert.equal(f.acknowledgements.length, 1);

    assertLeaseRelinquished(f, r);

    assert.ok(
        f.calls.indexOf("lease-relinquishment") >
        f.calls.indexOf("acknowledge")
    );
});

await test("Pending transaction relinquishes worker lease", async () => {
    const f = enableLeaseFixture(
        await blockchainRecoveryFixture()
    );

    f.provider.getTransaction =
        async () => f.transaction;

    const r = await f.execute();

    assert.equal(r.action, "wait");
    assert.equal(f.broadcasts.length, 0);
    assert.equal(f.signedCount(), 0);

    assertLeaseRelinquished(f, r);
});

await test("Receipt verification required relinquishes worker lease", async () => {
    const f = enableLeaseFixture(
        await finalizedReceiptFixture()
    );

    f.financial.enableReceiptVerification = false;

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_receipt_verification_required"
    );

    assertLeaseRelinquished(f, r);
});

await test("Receipt awaiting finality relinquishes worker lease", async () => {
    const f = enableLeaseFixture(
        await finalizedReceiptFixture()
    );

    f.receiptState.finalizedNumber = 99;

    const r = await f.execute();

    assert.equal(r.action, "wait");
    assert.equal(f.broadcasts.length, 0);

    assertLeaseRelinquished(f, r);
});

await test("Verified receipt relinquishes worker lease", async () => {
    const f = enableLeaseFixture(
        await finalizedReceiptFixture()
    );

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assert.equal(
        r.reason,
        "executor_receipt_finalized"
    );

    assertLeaseRelinquished(f, r);
});

await test("Atomic payment completion bypasses lease relinquishment", async () => {
    const f = enableLeaseFixture(
        await ledgerCompletionFixture()
    );

    const r = await f.execute();

    assert.equal(
        r.reason,
        "executor_payment_completed"
    );

    assert.equal(r.signerReleased, true);
    assert.equal(f.completions.length, 1);
    assert.equal(f.relinquishments.length, 0);
});

await test("Recovered committed payment bypasses lease relinquishment", async () => {
    const f = enableLeaseFixture(
        await completionRecoveryFixture()
    );

    const r = await f.execute();

    assert.equal(
        r.reason,
        "executor_payment_completion_recovered"
    );

    assert.equal(r.signerReleased, true);
    assert.equal(f.recoveries.length, 1);
    assert.equal(f.relinquishments.length, 0);
});

await test("Uncommitted completion retains worker lease", async () => {
    const f = enableLeaseFixture(
        await completionRecoveryFixture("incomplete")
    );

    const r = await f.execute();

    assert.equal(r.action, "retry");
    assert.equal(r.requiresSignerLease, true);

    assertLeaseRetained(f, r);
});

await test("Inconsistent completion retains worker lease", async () => {
    const f = enableLeaseFixture(
        await completionRecoveryFixture("blocked")
    );

    const r = await f.execute();

    assert.equal(r.action, "blocked");

    assertLeaseRetained(f, r);
});

await test("Uncertain broadcast retains worker lease", async () => {
    const f = enableLeaseFixture(broadcastFixture());

    f.provider.broadcastTransaction =
        async () => {
            throw new Error("network_timeout");
        };

    const r = await f.execute();

    assert.equal(r.action, "retry");
    assert.equal(r.reason, "broadcast_outcome_unknown");

    assertLeaseRetained(f, r);
});

await test("Uncertain broadcast acknowledgement retains worker lease", async () => {
    const f = enableLeaseFixture(broadcastFixture());

    f.repository.recordBroadcastAcknowledgement =
        async () => {
            throw new Error("acknowledgement_failure");
        };

    const r = await f.execute();

    assert.equal(r.action, "retry");

    assert.equal(
        r.reason,
        "broadcast_acknowledgement_outcome_unknown"
    );

    assertLeaseRetained(f, r);
});

await test("Invalid receipt retains worker lease", async () => {
    const f = enableLeaseFixture(
        await finalizedReceiptFixture()
    );

    f.receipt.logs = [];

    const r = await f.execute();

    assert.equal(r.action, "blocked");

    assertLeaseRetained(f, r);
});

await test("Unexpected provider exception retains worker lease", async () => {
    const f = enableLeaseFixture(
        await finalizedReceiptFixture()
    );

    f.provider.getTransactionReceipt =
        async () => {
            throw new Error("receipt_provider_failure");
        };

    await assert.rejects(
        f.execute(),
        /receipt_provider_failure/
    );

    assert.equal(f.relinquishments.length, 0);
});

await test("Disabled lease relinquishment preserves existing behaviour", async () => {
    const f = enableLeaseFixture(executorFixture());

    f.financial.enableLeaseRelinquishment = false;

    const r = await f.execute();

    assert.equal(r.action, "progress");

    assertLeaseRetained(f, r);
});

await test("Nonboolean lease configuration rejected", async () => {
    const f = enableLeaseFixture(executorFixture());

    f.financial.enableLeaseRelinquishment = "true";

    await assert.rejects(
        f.execute(),
        /executor_invalid_lease_relinquishment_configuration/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Missing relinquishment dependency rejected", async () => {
    const f = enableLeaseFixture(executorFixture());

    delete f.repository.relinquishSignerLease;

    await assert.rejects(
        f.execute(),
        /executor_missing_lease_relinquishment/
    );

    assert.equal(
        f.calls.includes("guarded-reserve"),
        false
    );
});

await test("Relinquishment occurs inside separate database transaction", async () => {
    const f = enableLeaseFixture(broadcastFixture());

    let active = false;

    const original = f.repository.withTransaction;

    f.repository.withTransaction =
        async fn => {
            assert.equal(active, false);

            active = true;

            try {
                return await original(fn);
            } finally {
                active = false;
            }
        };

    const relinquish =
        f.repository.relinquishSignerLease;

    f.repository.relinquishSignerLease =
        async (...args) => {
            assert.equal(active, true);

            return relinquish(...args);
        };

    const r = await f.execute();

    assertLeaseRelinquished(f, r);
    assert.equal(active, false);
});

await test("Lost worker ownership stops relinquishment", async () => {
    const f = enableLeaseFixture(broadcastFixture());

    f.repository.relinquishSignerLease =
        async () => {
            throw new Error("signer_ownership_lost");
        };

    await assert.rejects(
        f.execute(),
        /signer_ownership_lost/
    );

    assert.equal(f.broadcasts.length, 1);
    assert.equal(f.acknowledgements.length, 1);
    assert.equal(f.signedCount(), 1);
});

await test("Uncertain relinquishment commit does not repeat payment", async () => {
    const f = enableLeaseFixture(broadcastFixture());

    const original = f.repository.withTransaction;

    f.repository.withTransaction =
        async fn => {
            const before = f.relinquishments.length;

            const r = await original(fn);

            if (f.relinquishments.length > before) {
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
        f.execute(),
        error =>
            error.code ===
            "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
    );

    assert.equal(f.broadcasts.length, 1);
    assert.equal(f.signedCount(), 1);
    assert.equal(f.relinquishments.length, 1);
});

for (const [field, value] of [
    ["action", "unknown"],
    ["reason", "incorrect_reason"],
    ["contractId", "999"],
    ["obligationId", "999"],
    ["paymentId", "999"],
    ["chainId", "1"],
    ["signerAddress", "0x" + "ff".repeat(20)],
    ["nonce", "999"],
    ["reservationPreserved", false]
]) {
    await test(
        "Invalid relinquishment response rejected: " +
            field,
        async () => {
            const f =
                enableLeaseFixture(executorFixture());

            const relinquish =
                f.repository.relinquishSignerLease;

            f.repository.relinquishSignerLease =
                async (...args) => ({
                    ...await relinquish(...args),
                    [field]: value
                });

            await assert.rejects(
                f.execute(),
                /executor_lease_relinquishment_mismatch/
            );

            assert.equal(f.signedCount(), 1);
            assert.equal(f.relinquishments.length, 1);
        }
    );
}

await test("Null relinquishment response rejected", async () => {
    const f = enableLeaseFixture(executorFixture());

    f.repository.relinquishSignerLease =
        async () => null;

    await assert.rejects(
        f.execute(),
        /executor_lease_relinquishment_mismatch/
    );
});

await test("Relinquished execution result excludes private ownership data", async () => {
    const f = enableLeaseFixture(broadcastFixture());

    const r = await f.execute();

    assertLeaseRelinquished(f, r);

    const serialized = JSON.stringify(r);

    assert.equal(
        serialized.includes(f.reservation.token),
        false
    );

    assert.equal(
        serialized.includes(
            f.persisted().signedTransaction
        ),
        false
    );

    assert.equal("reservation" in r, false);
    assert.equal("token" in r, false);
    assert.equal("signedTransaction" in r, false);
});

console.log(
    "ALL " + passed +
    " SIGNING AND EXECUTOR FINANCIAL INTEGRATION TESTS PASSED"
);






