import assert from "node:assert/strict";

import {
    Wallet,
    Interface,
    Transaction
} from "ethers";

import {
    createSettlementRepository
} from "../../lib/settlement/repository.js";

const wallet = Wallet.createRandom();

const signer = wallet.address.toLowerCase();
const escrow = "0x" + "34".repeat(20);
const author = "0x" + "56".repeat(20);
const reviewer = "0x" + "78".repeat(20);
const journal = "0x" + "90".repeat(20);
const ar = "0x" + "ab".repeat(20);

const token = "11111111-2222-3333-4444-555555555555";

const abi = new Interface([
    "function releaseFromAuthor(address author, address recipient, uint256 amount, string reason)"
]);

const signedTransaction = await wallet.signTransaction({
    type: 2,
    chainId: 11155111n,
    nonce: 6,
    to: escrow,
    value: 0n,
    gasLimit: 100000n,
    maxFeePerGas: 2n,
    maxPriorityFeePerGas: 1n,
    data: abi.encodeFunctionData(
        "releaseFromAuthor",
        [
            author,
            reviewer,
            810000n,
            "reviewer_payment_contract_6"
        ]
    )
});

const txHash = Transaction.from(
    signedTransaction
).hash;

let passed = 0;

function fixture() {
    const state = {
        updates: 0,
        commits: 0,
        rollbacks: 0,
        begins: 0,
        releases: 0,
        destroys: 0,
        affectedRows: 1,
        commitFailure: false,
        updateFailure: false,
        sqlMode: "NO_ENGINE_SUBSTITUTION",
        broadcastAt: null,
        clock: "2026-11-28 21:00:00"
    };

    const reservation = {
        contractId: "6",
        obligationId: "1",
        paymentId: "2",
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6",
        token
    };

    const contract = {
        contract_status: "active",
        escrow_locked: 1
    };

    const obligation = {
        id: "1",
        contract_id: "6",
        reviewer_journal_contract_id: "13",
        author_id: "14",
        reviewer_id: "16",
        journal_id: "7",
        chain_id: "11155111",
        escrow_address: escrow,
        author_wallet: author,
        contract_wei: "1000000",
        ar_fee_wei: "100000",
        journal_basis_points: 1000,
        reviewer_wei: "810000",
        journal_wei: "90000",
        terms_source: "contract_activation",
        status: "settling"
    };

    const payments = [
        {
            id: "2",
            obligation_id: "1",
            recipient_role: "reviewer",
            recipient_wallet: reviewer,
            amount_wei: "810000",
            payment_reason:
                "reviewer_payment_contract_6",
            status: "executing",
            ledger_transaction_id: null
        },
        {
            id: "3",
            obligation_id: "1",
            recipient_role: "journal",
            recipient_wallet: journal,
            amount_wei: "90000",
            payment_reason:
                "journal_payment_contract_6",
            status: "pending",
            ledger_transaction_id: null
        },
        {
            id: "4",
            obligation_id: "1",
            recipient_role: "ar",
            recipient_wallet: ar,
            amount_wei: "100000",
            payment_reason:
                "ar_fee_contract_6",
            status: "pending",
            ledger_transaction_id: null
        }
    ];

    const signerRow = {
        active_payment_id: "2",
        reserved_nonce: "6",
        lock_token: token,
        lease_active: 1,
        blocked: 0
    };

    const attempt = {
        id: "1",
        payment_id: "2",
        attempt_number: 1,
        chain_id: "11155111",
        signer_address: signer,
        nonce: "6",
        tx_hash: txHash,
        signed_transaction: signedTransaction,
        gas_limit: "100000",
        max_fee_per_gas_wei: "2",
        max_priority_fee_per_gas_wei: "1",
        status: "signed"
    };

    const acknowledgement = {
        action: "broadcast",
        reason: "persisted_transaction_submitted",
        attemptId: "1",
        paymentId: "2",
        txHash
    };

    let snapshot;

    const conn = {
        async query(sql, params = []) {
            const q = sql.replace(/\s+/g, " ").trim();

            if (
                q ===
                "SELECT @@SESSION.sql_mode AS sql_mode"
            ) {
                return [[{
                    sql_mode: state.sqlMode
                }]];
            }

            if (
                q.startsWith("SET SESSION sql_mode")
            ) {
                state.sqlMode = params[0];
                return [{ affectedRows: 0 }];
            }

            if (
                q.includes(
                    "FROM author_reviewer_contracts"
                )
            ) {
                assert.deepEqual(params, ["6"]);
                assert.match(q, /FOR UPDATE/);
                return [[{ ...contract }]];
            }

            if (
                q.includes("FROM settlement_obligations")
            ) {
                assert.deepEqual(params, ["6"]);
                assert.match(q, /FOR UPDATE/);
                return [[{ ...obligation }]];
            }

            if (
                q.includes("FROM settlement_payments")
            ) {
                assert.deepEqual(params, ["1"]);
                assert.match(q, /FOR UPDATE/);

                return [
                    payments.map(row => ({ ...row }))
                ];
            }

            if (
                q.includes("FROM settlement_signers")
            ) {
                assert.deepEqual(
                    params,
                    ["11155111", signer]
                );

                assert.match(q, /FOR UPDATE/);

                return [[{ ...signerRow }]];
            }

            if (
                q.includes(
                    "FROM settlement_transaction_attempts"
                )
            ) {
                assert.deepEqual(params, ["2"]);
                assert.match(q, /FOR UPDATE/);

                return [
                    state.missingAttempt
                        ? []
                        : [{ ...attempt }]
                ];
            }

            if (
                q.startsWith(
                    "UPDATE settlement_transaction_attempts"
                )
            ) {
                state.updates++;

                assert.deepEqual(params, [
                    "1",
                    "2",
                    "11155111",
                    txHash
                ]);

                assert.match(
                    q,
                    /status = 'broadcast'/
                );

                assert.match(
                    q,
                    /AND status = 'signed'/
                );

                assert.match(
                    q,
                    /broadcast_at = COALESCE/
                );

                if (state.updateFailure) {
                    throw new Error("simulated_update_failure");
                }

                if (state.affectedRows === 1) {
                    attempt.status = "broadcast";

                    state.broadcastAt ??= state.clock;
                }

                return [{
                    affectedRows: state.affectedRows
                }];
            }

            throw new Error(
                "Unexpected SQL: " + q
            );
        },

        async beginTransaction() {
            state.begins++;

            assert.match(
                state.sqlMode,
                /STRICT_ALL_TABLES/
            );

            snapshot = {
                status: attempt.status,
                broadcastAt: state.broadcastAt
            };
        },

        async commit() {
            state.commits++;

            if (state.commitFailure) {
                throw new Error(
                    "simulated_commit_connection_loss"
                );
            }
        },

        async rollback() {
            state.rollbacks++;

            attempt.status = snapshot.status;
            state.broadcastAt = snapshot.broadcastAt;
        },

        release() {
            state.releases++;
        },

        destroy() {
            state.destroys++;
        }
    };

    const repository = createSettlementRepository({
        async getConnection() {
            return conn;
        }
    });

    async function record() {
        return repository.withTransaction(
            conn =>
                repository.recordBroadcastAcknowledgement(
                    conn,
                    reservation,
                    acknowledgement
                )
        );
    }

    return {
        state,
        reservation,
        contract,
        obligation,
        payments,
        signerRow,
        attempt,
        acknowledgement,
        repository,
        record
    };
}

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function rejected(f, pattern) {
    await assert.rejects(f.record(), pattern);

    assert.equal(f.state.commits, 0);
    assert.equal(f.state.rollbacks, 1);
    assert.equal(f.state.updates, 0);
    assert.equal(f.state.releases, 1);
}

await test("Valid acknowledgement committed", async () => {
    const f = fixture();

    const result = await f.record();

    assert.equal(result.status, "broadcast");
    assert.equal(result.alreadyRecorded, false);
    assert.equal(result.txHash, txHash);
    assert.equal(f.attempt.status, "broadcast");
    assert.equal(f.state.updates, 1);
    assert.equal(f.state.commits, 1);
    assert.equal(f.state.rollbacks, 0);
    assert.equal(f.state.releases, 1);
});

await test("Repeated acknowledgement is idempotent", async () => {
    const f = fixture();

    await f.record();

    const result = await f.record();

    assert.equal(result.alreadyRecorded, true);
    assert.equal(f.state.updates, 1);
    assert.equal(f.state.commits, 2);
});

await test("Original broadcast timestamp preserved", async () => {
    const f = fixture();

    await f.record();

    const original = f.state.broadcastAt;

    f.state.clock = "2026-11-28 22:00:00";

    await f.record();

    assert.equal(f.state.broadcastAt, original);
    assert.equal(f.state.updates, 1);
});

await test("Invalid acknowledgement action rejected", async () => {
    const f = fixture();

    f.acknowledgement.action = "finalized";

    await rejected(
        f,
        /invalid_broadcast_acknowledgement/
    );
});

await test("Invalid acknowledgement reason rejected", async () => {
    const f = fixture();

    f.acknowledgement.reason = "unverified";

    await rejected(
        f,
        /invalid_broadcast_acknowledgement/
    );
});

await test("Wrong attempt identifier rejected", async () => {
    const f = fixture();

    f.acknowledgement.attemptId = "99";

    await rejected(
        f,
        /broadcast_acknowledgement_mismatch/
    );
});

await test("Wrong payment identifier rejected", async () => {
    const f = fixture();

    f.acknowledgement.paymentId = "99";

    await rejected(
        f,
        /broadcast_acknowledgement_mismatch/
    );
});

await test("Wrong transaction hash rejected", async () => {
    const f = fixture();

    f.acknowledgement.txHash =
        "0x" + "ff".repeat(32);

    await rejected(
        f,
        /broadcast_acknowledgement_mismatch/
    );
});

await test("Missing transaction rejected", async () => {
    const f = fixture();

    f.state.missingAttempt = true;

    await rejected(
        f,
        /persisted_transaction_missing/
    );
});

await test("Finalized attempt cannot be downgraded", async () => {
    const f = fixture();

    f.attempt.status = "finalized";

    await rejected(
        f,
        /transaction_not_acknowledgeable/
    );
});

await test("Reverted attempt cannot be acknowledged", async () => {
    const f = fixture();

    f.attempt.status = "reverted";

    await rejected(
        f,
        /transaction_not_acknowledgeable/
    );
});

await test("Lost signer ownership rejected", async () => {
    const f = fixture();

    f.signerRow.lock_token =
        "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

    await rejected(
        f,
        /signer_ownership_lost/
    );
});

await test("Expired signer lease rejected", async () => {
    const f = fixture();

    f.signerRow.lease_active = 0;

    await rejected(
        f,
        /signer_lease_expired/
    );
});

await test("Blocked signer rejected", async () => {
    const f = fixture();

    f.signerRow.blocked = 1;

    await rejected(
        f,
        /signer_blocked/
    );
});

await test("Changed reserved nonce rejected", async () => {
    const f = fixture();

    f.signerRow.reserved_nonce = "7";

    await rejected(
        f,
        /signer_reservation_mismatch/
    );
});

await test("Inactive contract rejected", async () => {
    const f = fixture();

    f.contract.contract_status = "fulfilled";

    await rejected(
        f,
        /contract_not_reserved/
    );
});

await test("Non-executing payment rejected", async () => {
    const f = fixture();

    f.payments[0].status = "pending";

    await rejected(
        f,
        /payment_not_executable/
    );
});

await test("Corrupted stored transaction hash rejected", async () => {
    const f = fixture();

    f.attempt.tx_hash =
        "0x" + "ff".repeat(32);

    await rejected(
        f,
        /persisted_transaction_integrity_failure/
    );
});

await test("Zero affected rows causes rollback", async () => {
    const f = fixture();

    f.state.affectedRows = 0;

    await assert.rejects(
        f.record(),
        /broadcast_acknowledgement_update_failed/
    );

    assert.equal(f.state.updates, 1);
    assert.equal(f.state.commits, 0);
    assert.equal(f.state.rollbacks, 1);
    assert.equal(f.attempt.status, "signed");
});

await test("SQL update failure causes rollback", async () => {
    const f = fixture();

    f.state.updateFailure = true;

    await assert.rejects(
        f.record(),
        /simulated_update_failure/
    );

    assert.equal(f.state.commits, 0);
    assert.equal(f.state.rollbacks, 1);
    assert.equal(f.attempt.status, "signed");
});

await test("Commit failure reported as uncertain", async () => {
    const f = fixture();

    f.state.commitFailure = true;

    await assert.rejects(
        f.record(),
        {
            code: "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
        }
    );

    assert.equal(f.state.commits, 1);
    assert.equal(f.state.rollbacks, 0);
    assert.equal(f.state.destroys, 1);
});

await test("Original SQL mode restored", async () => {
    const f = fixture();

    const original = f.state.sqlMode;

    await f.record();

    assert.equal(f.state.sqlMode, original);
});

await test("Acknowledgement result is immutable", async () => {
    const f = fixture();

    const result = await f.record();

    assert.equal(Object.isFrozen(result), true);
});

console.log(
    `ALL ${passed} REPOSITORY ACKNOWLEDGEMENT TESTS PASSED`
);
