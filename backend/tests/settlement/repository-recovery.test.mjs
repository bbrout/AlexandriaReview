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


    const evidence = {
        action: "finalized",
        reason: "settlement_receipt_verified",
        receiptStatus: 1,
        paymentId: "2",
        obligationId: "1",
        chainId: "11155111",
        signerAddress: signer,
        nonce: "6",
        txHash,
        blockNumber: 100,
        blockHash: "0x" + "11".repeat(32),
        finalizedBlockNumber: 120,
        finalizedBlockHash: "0x" + "22".repeat(32),
        logIndex: 0,
        author,
        recipient: reviewer,
        escrowAddress: escrow,
        amountWei: "810000",
        paymentReason: "reviewer_payment_contract_6",
        gasUsed: "44434",
        effectiveGasPriceWei: "2",
        gasCostWei: "88868"
    };

    state.writes = [];
    state.operations = [];
    state.ledger = [];
    state.failAt = null;
    state.zeroAt = null;
    state.missingAuthor = false;
    state.missingLedger = false;
    state.duplicateLedger = false;

    function write(name, apply) {
        state.writes.push(name);

        if (state.failAt === name) {
            throw new Error("simulated_failure_" + name);
        }

        if (state.zeroAt === name) {
            return [{ affectedRows: 0 }];
        }

        apply();

        return [{ affectedRows: 1 }];
    }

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


            if (q.includes("FROM authors")) {
                assert.deepEqual(params, ["14"]);
                assert.match(q, /FOR UPDATE/);

                state.operations.push("author_lock");

                return [
                    state.missingAuthor
                        ? []
                        : [{ id: 14 }]
                ];
            }

            if (
                q.includes("FROM settlement_obligations") &&
                !q.includes("FOR UPDATE")
            ) {
                assert.deepEqual(params, ["6"]);

                return [[{
                    author_id: obligation.author_id
                }]];
            }

            if (
                q.includes("FROM author_escrow_transactions") &&
                q.includes("WHERE tx_hash = ?")
            ) {
                assert.deepEqual(params, [txHash]);
                assert.match(q, /FOR UPDATE/);

                return [
                    state.duplicateLedger
                        ? [{ id: "37" }]
                        : state.ledger
                ];
            }

            if (
                q.includes("FROM author_escrow_transactions") &&
                q.includes("WHERE author_id = ?")
            ) {
                assert.deepEqual(params, ["14"]);
                assert.match(q, /FOR UPDATE/);

                return [
                    state.missingLedger
                        ? []
                        : [{
                            id: "36",
                            running_balance_eth:
                                "0.000000000002000000",
                            running_locked_eth:
                                "0.000000000001000000",
                            running_available_eth:
                                "0.000000000001000000"
                        }]
                ];
            }

            if (
                q.startsWith(
                    "INSERT INTO author_escrow_transactions"
                )
            ) {
                assert.equal(
                    (q.match(/\?/g) || []).length,
                    params.length
                );

                assert.deepEqual(params.slice(0, 11), [
                    "14",
                    "reviewer_payment",
                    "6",
                    "0.000000000000810000",
                    "0.000000000000000000",
                    "0.000000000000810000",
                    "0.000000000000088868",
                    "-0.000000000000810000",
                    "0.000000000001190000",
                    "0.000000000000190000",
                    "0.000000000001000000"
                ]);

                assert.equal(params[12], txHash);
                assert.equal(params[13], reviewer);

                return write("ledger", () => {
                    state.ledger.push({
                        id: "37",
                        author_id: params[0],
                        transaction_type: params[1],
                        source_table:
                            "author_reviewer_contracts",
                        source_id: params[2],
                        debit_eth: params[3],
                        credit_eth: params[4],
                        gross_eth: params[5],
                        gas_eth: params[6],
                        lock_delta_eth: params[7],
                        running_balance_eth: params[8],
                        running_locked_eth: params[9],
                        running_available_eth: params[10],
                        tx_hash: params[12],
                        wallet_address: params[13]
                    });
                });
            }

            if (
                q.includes(
                    "CAST(LAST_INSERT_ID() AS CHAR)"
                )
            ) {
                return [[{
                    ledger_transaction_id: "37"
                }]];
            }

            if (
                q.includes(
                    "FROM author_reviewer_contracts"
                )
            ) {
                assert.deepEqual(params, ["6"]);
                assert.match(q, /FOR UPDATE/);

                state.operations.push("contract_lock");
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
                assert.match(q, /status = 'finalized'/);

                assert.deepEqual(params, [
                    "100",
                    evidence.blockHash,
                    "120",
                    evidence.finalizedBlockHash,
                    0,
                    "44434",
                    "2",
                    "1",
                    "2",
                    "11155111",
                    txHash
                ]);

                return write("attempt", () => {
                    attempt.status = "finalized";
                    attempt.receipt_block_number = params[0];
                    attempt.receipt_block_hash = params[1];
                    attempt.finalized_block_number = params[2];
                    attempt.finalized_block_hash = params[3];
                    attempt.receipt_log_index = params[4];
                    attempt.gas_used = params[5];
                    attempt.effective_gas_price_wei =
                        params[6];
                });
            }

            if (
                q.startsWith("UPDATE settlement_payments")
            ) {
                assert.match(q, /status = 'paid'/);
                assert.match(q, /status = 'executing'/);
                assert.match(
                    q,
                    /ledger_transaction_id IS NULL/
                );

                assert.deepEqual(params, [
                    "37", "2", "1"
                ]);

                return write("payment", () => {
                    payments[0].status = "paid";
                    payments[0].ledger_transaction_id = "37";
                    payments[0].paid_at = state.clock;
                });
            }

            if (
                q.startsWith("UPDATE settlement_signers")
            ) {
                assert.match(
                    q,
                    /active_payment_id = NULL/
                );

                assert.match(
                    q,
                    /lock_expires_at > UTC_TIMESTAMP/
                );

                assert.deepEqual(params, [
                    "11155111",
                    signer,
                    "2",
                    "6",
                    token
                ]);

                return write("signer", () => {
                    signerRow.active_payment_id = null;
                    signerRow.reserved_nonce = null;
                    signerRow.lock_token = null;
                    signerRow.lease_active = 0;
                });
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

            snapshot = structuredClone({
                attempt,
                payments,
                signerRow,
                ledger: state.ledger
            });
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

            for (const key of Object.keys(attempt)) {
                delete attempt[key];
            }

            Object.assign(attempt, snapshot.attempt);

            payments.splice(
                0,
                payments.length,
                ...snapshot.payments
            );

            Object.assign(
                signerRow,
                snapshot.signerRow
            );

            state.ledger = snapshot.ledger;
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
                repository.completeFinalizedPayment(
                    conn,
                    reservation,
                    evidence
                )
        );
    }

    async function recover() {
        return repository.withTransaction(
            conn =>
                repository.reconcilePaymentCompletion(
                    conn,
                    reservation,
                    evidence
                )
        );
    }

    return {
        recover,
        state,
        reservation,
        contract,
        obligation,
        payments,
        signerRow,
        attempt,
        acknowledgement,
        evidence,
        repository,
        record
    };
}



async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function recoverWithoutWrites(f) {
    const before = structuredClone({
        ledger: f.state.ledger,
        payments: f.payments,
        attempt: f.attempt,
        signer: f.signerRow,
        obligation: f.obligation,
        contract: f.contract
    });

    const writes = f.state.writes.length;

    const result = await f.recover();

    assert.equal(f.state.writes.length, writes);

    assert.deepEqual({
        ledger: f.state.ledger,
        payments: f.payments,
        attempt: f.attempt,
        signer: f.signerRow,
        obligation: f.obligation,
        contract: f.contract
    }, before);

    return result;
}

async function completedFixture() {
    const f = fixture();
    await f.record();
    return f;
}

async function expectBlocked(f, reason) {
    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "blocked");
    assert.equal(r.reason, reason);
}

await test("Committed payment recovered", async () => {
    const f = await completedFixture();
    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "completed");
    assert.equal(
        r.reason,
        "payment_completion_already_committed"
    );
    assert.equal(r.paymentId, "2");
    assert.equal(r.obligationId, "1");
    assert.equal(r.attemptId, "1");
    assert.equal(r.ledgerTransactionId, "37");
    assert.equal(r.txHash, txHash);
});

await test("Uncommitted payment recovered", async () => {
    const f = fixture();
    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "incomplete");
    assert.equal(
        r.reason,
        "payment_completion_not_committed"
    );
    assert.equal(r.txHash, txHash);
    assert.equal(r.attemptId, "1");
    assert.equal(
        r.requiresFreshReceiptVerification,
        true
    );
    assert.equal(r.requiresSignerLease, true);
});

await test("Lost acknowledgement after commit", async () => {
    const f = fixture();
    f.state.commitFailure = true;

    await assert.rejects(
        f.record(),
        error =>
            error.code ===
                "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
    );

    assert.equal(f.state.destroys, 1);

    // Simulate a fresh connection observing
    // the successfully committed database state.

    f.state.commitFailure = false;

    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "completed");
    assert.equal(f.state.ledger.length, 1);
});

await test("Failed write leaves recoverable payment", async () => {
    const f = fixture();

    f.state.failAt = "signer";

    await assert.rejects(
        f.record(),
        /simulated_failure_signer/
    );

    assert.equal(f.state.rollbacks, 1);

    f.state.failAt = null;

    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "incomplete");
    assert.equal(f.state.ledger.length, 0);
});

await test("Completed payment needs no signer lease", async () => {
    const f = await completedFixture();

    assert.equal(f.signerRow.lock_token, null);
    assert.equal(f.signerRow.lease_active, 0);

    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "completed");
});

await test("Signer advanced to another payment", async () => {
    const f = await completedFixture();

    f.signerRow.active_payment_id = "3";
    f.signerRow.reserved_nonce = "7";
    f.signerRow.lock_token =
        "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    f.signerRow.lease_active = 1;

    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "completed");
    assert.equal(
        f.signerRow.active_payment_id,
        "3"
    );
});

await test("Incomplete payment with expired lease", async () => {
    const f = fixture();

    f.signerRow.lease_active = 0;

    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "incomplete");
    assert.equal(r.requiresSignerLease, true);
});

await test("Incomplete payment with blocked signer", async () => {
    const f = fixture();

    f.signerRow.blocked = 1;

    await expectBlocked(
        f,
        "recovery_payment_state_inconsistent"
    );
});

await test("Incomplete payment with wrong reserved nonce", async () => {
    const f = fixture();

    f.signerRow.reserved_nonce = "7";

    await expectBlocked(
        f,
        "recovery_payment_state_inconsistent"
    );
});

await test("Incomplete payment with displaced signer", async () => {
    const f = fixture();

    f.signerRow.active_payment_id = "3";

    await expectBlocked(
        f,
        "recovery_payment_state_inconsistent"
    );
});

await test("Unfinalized evidence rejected", async () => {
    const f = fixture();

    f.evidence.action = "wait";

    await expectBlocked(
        f,
        "invalid_recovery_evidence"
    );
});

await test("Reverted receipt rejected", async () => {
    const f = fixture();

    f.evidence.receiptStatus = 0;

    await expectBlocked(
        f,
        "invalid_recovery_evidence"
    );
});

await test("Wrong payment identifier rejected", async () => {
    const f = fixture();

    f.evidence.paymentId = "99";

    await expectBlocked(
        f,
        "invalid_recovery_evidence"
    );
});

await test("Wrong payment amount rejected", async () => {
    const f = fixture();

    f.evidence.amountWei = "1";

    await expectBlocked(
        f,
        "recovery_payment_identity_mismatch"
    );
});

await test("Wrong recipient rejected", async () => {
    const f = fixture();

    f.evidence.recipient = journal;

    await expectBlocked(
        f,
        "recovery_payment_identity_mismatch"
    );
});

await test("Missing signed transaction rejected", async () => {
    const f = fixture();

    f.state.missingAttempt = true;

    await expectBlocked(
        f,
        "recovery_attempt_count_mismatch"
    );
});

await test("Corrupted signed transaction rejected", async () => {
    const f = fixture();

    f.attempt.signed_transaction = "0x1234";

    await expectBlocked(
        f,
        "recovery_signed_transaction_invalid"
    );
});

await test("Wrong transaction hash rejected", async () => {
    const f = fixture();

    f.evidence.txHash = "0x" + "ff".repeat(32);

    await expectBlocked(
        f,
        "recovery_transaction_identity_mismatch"
    );
});

await test("Paid payment without ledger rejected", async () => {
    const f = await completedFixture();

    f.state.ledger.length = 0;

    await expectBlocked(
        f,
        "recovery_completed_state_inconsistent"
    );
});

await test("Paid payment with unfinalized attempt rejected", async () => {
    const f = await completedFixture();

    f.attempt.status = "broadcast";

    await expectBlocked(
        f,
        "recovery_completed_state_inconsistent"
    );
});

await test("Paid payment retaining signer rejected", async () => {
    const f = await completedFixture();

    f.signerRow.active_payment_id = "2";
    f.signerRow.reserved_nonce = "6";

    await expectBlocked(
        f,
        "recovery_completed_state_inconsistent"
    );
});

await test("Duplicate ledger records rejected", async () => {
    const f = await completedFixture();

    f.state.ledger.push({
        ...f.state.ledger[0],
        id: "38"
    });

    await expectBlocked(
        f,
        "recovery_completed_state_inconsistent"
    );
});

await test("Wrong ledger association rejected", async () => {
    const f = await completedFixture();

    f.payments[0].ledger_transaction_id = "38";

    await expectBlocked(
        f,
        "recovery_ledger_identity_mismatch"
    );
});

await test("Wrong ledger author rejected", async () => {
    const f = await completedFixture();

    f.state.ledger[0].author_id = "99";

    await expectBlocked(
        f,
        "recovery_ledger_identity_mismatch"
    );
});

await test("Wrong ledger transaction type rejected", async () => {
    const f = await completedFixture();

    f.state.ledger[0].transaction_type =
        "journal_payment";

    await expectBlocked(
        f,
        "recovery_ledger_identity_mismatch"
    );
});

await test("Wrong ledger contract rejected", async () => {
    const f = await completedFixture();

    f.state.ledger[0].source_id = "99";

    await expectBlocked(
        f,
        "recovery_ledger_identity_mismatch"
    );
});

await test("Wrong receipt block rejected", async () => {
    const f = await completedFixture();

    f.evidence.blockNumber = 101;

    await expectBlocked(
        f,
        "recovery_receipt_mismatch"
    );
});

await test("Wrong receipt block hash rejected", async () => {
    const f = await completedFixture();

    f.evidence.blockHash = "0x" + "33".repeat(32);

    await expectBlocked(
        f,
        "recovery_receipt_mismatch"
    );
});

await test("Wrong receipt log index rejected", async () => {
    const f = await completedFixture();

    f.evidence.logIndex = 1;

    await expectBlocked(
        f,
        "recovery_receipt_mismatch"
    );
});

await test("Wrong receipt gas consumption rejected", async () => {
    const f = await completedFixture();

    f.evidence.gasUsed = "44435";

    await expectBlocked(
        f,
        "recovery_receipt_mismatch"
    );
});

await test("Wrong ledger debit rejected", async () => {
    const f = await completedFixture();

    f.state.ledger[0].debit_eth =
        "0.000000000000810001";

    await expectBlocked(
        f,
        "recovery_ledger_amount_mismatch"
    );
});

await test("Wrong ledger gas expenditure rejected", async () => {
    const f = await completedFixture();

    f.state.ledger[0].gas_eth =
        "0.000000000000088869";

    await expectBlocked(
        f,
        "recovery_ledger_amount_mismatch"
    );
});

await test("Wrong ledger lock deduction rejected", async () => {
    const f = await completedFixture();

    f.state.ledger[0].lock_delta_eth =
        "-0.000000000000810001";

    await expectBlocked(
        f,
        "recovery_ledger_amount_mismatch"
    );
});

await test("Inconsistent running balances rejected", async () => {
    const f = await completedFixture();

    f.state.ledger[0].running_available_eth =
        "0.000000000001000001";

    await expectBlocked(
        f,
        "recovery_ledger_amount_mismatch"
    );
});

await test("Malformed ledger amount rejected", async () => {
    const f = await completedFixture();

    f.state.ledger[0].debit_eth = "invalid";

    await expectBlocked(
        f,
        "recovery_ledger_amount_invalid"
    );
});

await test("Executing payment with ledger entry rejected", async () => {
    const f = fixture();

    f.state.duplicateLedger = true;

    await expectBlocked(
        f,
        "recovery_payment_state_inconsistent"
    );
});

await test("Repeated recovery never duplicates ledger", async () => {
    const f = await completedFixture();

    for (let i = 0; i < 5; i++) {
        const r = await recoverWithoutWrites(f);

        assert.equal(r.action, "completed");
        assert.equal(r.ledgerTransactionId, "37");
    }

    assert.equal(f.state.ledger.length, 1);
    assert.equal(f.state.writes.length, 4);
});

await test("Recovery result immutable", async () => {
    const f = fixture();
    const r = await recoverWithoutWrites(f);

    assert.equal(Object.isFrozen(r), true);
});

// Historical finality recovery integration tests.

function advanceFinality(f) {
    const originalNumber =
        f.evidence.finalizedBlockNumber;

    const originalHash =
        f.evidence.finalizedBlockHash;

    f.evidence.finalizedBlockNumber = 140;
    f.evidence.finalizedBlockHash =
        "0x" + "44".repeat(32);

    f.evidence.historicalFinality = {
        action: "historical_finality_verified",
        chainId: f.reservation.chainId,
        finalizedBlockNumber: originalNumber,
        finalizedBlockHash: originalHash,
        observedFinalizedBlockNumber: 140,
        observedFinalizedBlockHash:
            f.evidence.finalizedBlockHash
    };
}

await test("Finality anchor persisted correctly", async () => {
    const f = await completedFixture();

    assert.equal(
        f.attempt.finalized_block_number,
        "120"
    );

    assert.equal(
        f.attempt.finalized_block_hash,
        f.evidence.finalizedBlockHash
    );

    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "completed");
});

await test("Missing stored finality number rejected", async () => {
    const f = await completedFixture();

    f.attempt.finalized_block_number = null;

    await expectBlocked(
        f,
        "recovery_missing_or_invalid_finality_anchor"
    );
});

await test("Missing stored finality hash rejected", async () => {
    const f = await completedFixture();

    f.attempt.finalized_block_hash = null;

    await expectBlocked(
        f,
        "recovery_missing_or_invalid_finality_anchor"
    );
});

await test("Malformed stored finality number rejected", async () => {
    const f = await completedFixture();

    f.attempt.finalized_block_number = "120.5";

    await expectBlocked(
        f,
        "recovery_missing_or_invalid_finality_anchor"
    );
});

await test("Malformed stored finality hash rejected", async () => {
    const f = await completedFixture();

    f.attempt.finalized_block_hash = "invalid";

    await expectBlocked(
        f,
        "recovery_missing_or_invalid_finality_anchor"
    );
});

await test("Stored finality before receipt rejected", async () => {
    const f = await completedFixture();

    f.attempt.finalized_block_number = "99";

    await expectBlocked(
        f,
        "recovery_finality_block_order_mismatch"
    );
});

await test("Regressing observed finality rejected", async () => {
    const f = await completedFixture();

    f.evidence.finalizedBlockNumber = 119;

    await expectBlocked(
        f,
        "recovery_finality_block_order_mismatch"
    );
});

await test("Conflicting same-height finality rejected", async () => {
    const f = await completedFixture();

    f.evidence.finalizedBlockHash =
        "0x" + "55".repeat(32);

    await expectBlocked(
        f,
        "recovery_finality_hash_mismatch"
    );
});

await test("Invalid observed finality number rejected", async () => {
    const f = await completedFixture();

    f.evidence.finalizedBlockNumber = 120.5;

    await expectBlocked(
        f,
        "recovery_invalid_finality_evidence"
    );
});

await test("Invalid observed finality hash rejected", async () => {
    const f = await completedFixture();

    f.evidence.finalizedBlockHash = "invalid";

    await expectBlocked(
        f,
        "recovery_invalid_finality_evidence"
    );
});

await test("Advanced finality without verification rejected", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    delete f.evidence.historicalFinality;

    await expectBlocked(
        f,
        "recovery_historical_anchor_verification_required"
    );
});

await test("Advanced finality with verification recovered", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    const r = await recoverWithoutWrites(f);

    assert.equal(r.action, "completed");
    assert.equal(r.ledgerTransactionId, "37");

    assert.equal(f.state.ledger.length, 1);
    assert.equal(f.state.writes.length, 4);
});

await test("Unverified historical evidence rejected", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    f.evidence.historicalFinality.action =
        "unverified";

    await expectBlocked(
        f,
        "recovery_historical_anchor_verification_required"
    );
});

await test("Wrong historical blockchain rejected", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    f.evidence.historicalFinality.chainId = "1";

    await expectBlocked(
        f,
        "recovery_historical_anchor_mismatch"
    );
});

await test("Wrong historical block number rejected", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    f.evidence.historicalFinality.finalizedBlockNumber =
        121;

    await expectBlocked(
        f,
        "recovery_historical_anchor_mismatch"
    );
});

await test("Wrong historical block hash rejected", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    f.evidence.historicalFinality.finalizedBlockHash =
        "0x" + "66".repeat(32);

    await expectBlocked(
        f,
        "recovery_historical_anchor_mismatch"
    );
});

await test("Regressing historical observation rejected", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    f.evidence.historicalFinality
        .observedFinalizedBlockNumber = 139;

    await expectBlocked(
        f,
        "recovery_historical_observation_invalid"
    );
});

await test("Malformed historical observation rejected", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    f.evidence.historicalFinality
        .observedFinalizedBlockHash = "invalid";

    await expectBlocked(
        f,
        "recovery_historical_observation_invalid"
    );
});

await test("Conflicting historical observation rejected", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    f.evidence.historicalFinality
        .observedFinalizedBlockHash =
            "0x" + "77".repeat(32);

    await expectBlocked(
        f,
        "recovery_historical_observation_mismatch"
    );
});

await test("Repeated historical recovery remains read-only", async () => {
    const f = await completedFixture();

    advanceFinality(f);

    for (let i = 0; i < 5; i++) {
        const r = await recoverWithoutWrites(f);

        assert.equal(r.action, "completed");
        assert.equal(r.ledgerTransactionId, "37");
    }

    assert.equal(f.state.ledger.length, 1);
    assert.equal(f.state.writes.length, 4);

    assert.equal(
        f.attempt.finalized_block_number,
        "120"
    );
});

assert.equal(passed, 58);

console.log(
    `ALL ${passed} PAYMENT RECOVERY TESTS PASSED`
);
