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
                        tx_hash: txHash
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

    return {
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

function assertOriginalState(f) {
    assert.equal(f.state.ledger.length, 0);
    assert.equal(f.attempt.status, "signed");
    assert.equal(f.payments[0].status, "executing");
    assert.equal(
        f.payments[0].ledger_transaction_id,
        null
    );
    assert.equal(
        f.signerRow.active_payment_id,
        "2"
    );
    assert.equal(f.signerRow.reserved_nonce, "6");
    assert.equal(f.signerRow.lock_token, token);
}

async function rejected(f, pattern) {
    await assert.rejects(f.record(), pattern);

    assert.equal(f.state.commits, 0);
    assert.equal(f.state.rollbacks, 1);
    assert.equal(f.state.releases, 1);
    assert.equal(f.state.destroys, 0);

    assertOriginalState(f);
}

await test("Successful atomic payment completion", async () => {
    const f = fixture();
    const r = await f.record();

    assert.equal(r.status, "paid");
    assert.equal(r.paymentId, "2");
    assert.equal(r.attemptId, "1");
    assert.equal(r.ledgerTransactionId, "37");
    assert.equal(r.txHash, txHash);
    assert.equal(r.amountWei, "810000");
    assert.equal(r.gasCostWei, "88868");
    assert.equal(r.signerReleased, true);
    assert.equal(f.state.commits, 1);
    assert.equal(f.state.rollbacks, 0);
});

await test("Correct financial write ordering", async () => {
    const f = fixture();
    await f.record();

    assert.deepEqual(f.state.writes, [
        "ledger",
        "attempt",
        "payment",
        "signer"
    ]);
});

await test("Author locked before contract", async () => {
    const f = fixture();
    await f.record();

    assert.deepEqual(
        f.state.operations.slice(0, 2),
        ["author_lock", "contract_lock"]
    );
});

await test("Exact ledger association", async () => {
    const f = fixture();
    await f.record();

    assert.equal(f.state.ledger.length, 1);
    assert.equal(f.payments[0].status, "paid");
    assert.equal(
        f.payments[0].ledger_transaction_id,
        "37"
    );
});

await test("Finalized receipt persisted", async () => {
    const f = fixture();
    await f.record();

    assert.equal(f.attempt.status, "finalized");
    assert.equal(
        f.attempt.receipt_block_number,
        "100"
    );
    assert.equal(
        f.attempt.receipt_block_hash,
        f.evidence.blockHash
    );
    assert.equal(f.attempt.receipt_log_index, 0);
    assert.equal(f.attempt.gas_used, "44434");
    assert.equal(
        f.attempt.effective_gas_price_wei,
        "2"
    );
});

await test("Signer reservation released", async () => {
    const f = fixture();
    await f.record();

    assert.equal(f.signerRow.active_payment_id, null);
    assert.equal(f.signerRow.reserved_nonce, null);
    assert.equal(f.signerRow.lock_token, null);
});

await test("Other payments remain pending", async () => {
    const f = fixture();
    await f.record();

    assert.equal(f.payments[1].status, "pending");
    assert.equal(f.payments[2].status, "pending");
    assert.equal(f.obligation.status, "settling");
    assert.equal(f.contract.contract_status, "active");
});

await test("Unfinalized evidence rejected", async () => {
    const f = fixture();
    f.evidence.action = "wait";

    await rejected(f, /payment_finality_not_verified/);
});

await test("Reverted receipt rejected", async () => {
    const f = fixture();
    f.evidence.receiptStatus = 0;

    await rejected(f, /payment_finality_not_verified/);
});

await test("Invalid receipt block hash rejected", async () => {
    const f = fixture();
    f.evidence.blockHash = "0x1234";

    await rejected(
        f,
        /invalid_finalized_payment_evidence/
    );
});

await test("Invalid finality anchor rejected", async () => {
    const f = fixture();
    f.evidence.finalizedBlockNumber = 99;

    await rejected(
        f,
        /invalid_finalized_payment_evidence/
    );
});

await test("Wrong payment identifier rejected", async () => {
    const f = fixture();
    f.evidence.paymentId = "99";

    await rejected(
        f,
        /finalized_payment_reservation_mismatch/
    );
});

await test("Wrong signer rejected", async () => {
    const f = fixture();
    f.evidence.signerAddress = author;

    await rejected(
        f,
        /finalized_payment_reservation_mismatch/
    );
});

await test("Wrong nonce rejected", async () => {
    const f = fixture();
    f.evidence.nonce = "7";

    await rejected(
        f,
        /finalized_payment_reservation_mismatch/
    );
});

await test("Wrong transaction hash rejected", async () => {
    const f = fixture();
    f.evidence.txHash = "0x" + "ff".repeat(32);

    await rejected(
        f,
        /finalized_transaction_integrity_mismatch/
    );
});

await test("Missing persisted transaction rejected", async () => {
    const f = fixture();
    f.state.missingAttempt = true;

    await rejected(
        f,
        /persisted_transaction_missing/
    );
});

await test("Excessive gas consumption rejected", async () => {
    const f = fixture();
    f.evidence.gasUsed = "100001";
    f.evidence.gasCostWei = "200002";

    await rejected(
        f,
        /finalized_transaction_gas_mismatch/
    );
});

await test("Excessive gas price rejected", async () => {
    const f = fixture();
    f.evidence.effectiveGasPriceWei = "3";
    f.evidence.gasCostWei = "133302";

    await rejected(
        f,
        /finalized_transaction_gas_mismatch/
    );
});

await test("Contradictory gas expenditure rejected", async () => {
    const f = fixture();
    f.evidence.gasCostWei = "1";

    await rejected(
        f,
        /finalized_transaction_gas_mismatch/
    );
});

await test("Wrong payment amount rejected", async () => {
    const f = fixture();
    f.evidence.amountWei = "1";

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Wrong recipient rejected", async () => {
    const f = fixture();
    f.evidence.recipient = journal;

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Expired signer lease rejected", async () => {
    const f = fixture();
    f.signerRow.lease_active = 0;

    await rejected(f, /signer_lease_expired/);
});

await test("Missing author rejected", async () => {
    const f = fixture();
    f.state.missingAuthor = true;

    await rejected(f, /ledger_author_not_found/);
});

await test("Missing ledger rejected", async () => {
    const f = fixture();
    f.state.missingLedger = true;

    await rejected(f, /escrow_ledger_missing/);
});

await test("Duplicate ledger transaction rejected", async () => {
    const f = fixture();
    f.state.duplicateLedger = true;

    await rejected(
        f,
        /existing_ledger_payment_requires_reconciliation/
    );
});

for (const stage of [
    "ledger", "attempt", "payment", "signer"
]) {
    await test(
        `Rollback after ${stage} write failure`,
        async () => {
            const f = fixture();
            f.state.failAt = stage;

            await rejected(
                f,
                new RegExp("simulated_failure_" + stage)
            );
        }
    );
}

const zeroErrors = {
    ledger: /ledger_payment_insert_failed/,
    attempt: /finalized_attempt_update_failed/,
    payment: /settlement_payment_update_failed/,
    signer: /settlement_signer_release_failed/
};

for (const stage of [
    "ledger", "attempt", "payment", "signer"
]) {
    await test(
        `Rollback after zero affected ${stage} rows`,
        async () => {
            const f = fixture();
            f.state.zeroAt = stage;

            await rejected(f, zeroErrors[stage]);
        }
    );
}

await test("Uncertain commit requires reconciliation", async () => {
    const f = fixture();
    f.state.commitFailure = true;

    await assert.rejects(
        f.record(),
        error =>
            error.code ===
                "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
    );

    assert.equal(f.state.commits, 1);
    assert.equal(f.state.rollbacks, 0);
    assert.equal(f.state.destroys, 1);
    assert.equal(f.state.releases, 0);
});

await test("Repeated completion cannot debit twice", async () => {
    const f = fixture();

    await f.record();

    await assert.rejects(
        f.record(),
        /payment_not_executable/
    );

    assert.equal(f.state.ledger.length, 1);
    assert.equal(f.payments[0].status, "paid");
    assert.equal(f.state.commits, 1);
    assert.equal(f.state.rollbacks, 1);
});

await test("SQL mode restored after completion", async () => {
    const f = fixture();
    await f.record();

    assert.equal(
        f.state.sqlMode,
        "NO_ENGINE_SUBSTITUTION"
    );
});

await test("Completion result immutable", async () => {
    const r = await fixture().record();

    assert.equal(Object.isFrozen(r), true);
});

console.log(
    `ALL ${passed} ATOMIC PAYMENT COMPLETION TESTS PASSED`
);
