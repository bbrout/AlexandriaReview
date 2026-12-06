import assert from "node:assert/strict";

import {
    insertFinalizedLedgerPayment
} from "../../lib/settlement/ledger-persistence.js";

const author = "0x" + "56".repeat(20);
const recipient = "0x" + "78".repeat(20);
const escrow = "0x" + "34".repeat(20);
const txHash = "0x" + "12".repeat(32);

function fixture() {
    const obligation = {
        id: "1",
        contract_id: "6",
        author_id: "14",
        chain_id: "11155111",
        author_wallet: author,
        escrow_address: escrow,
        status: "settling"
    };

    const payment = {
        id: "2",
        obligation_id: "1",
        recipient_role: "reviewer",
        recipient_wallet: recipient,
        amount_wei: "60280000000000000",
        payment_reason: "reviewer_payment_contract_6",
        status: "executing",
        ledger_transaction_id: null
    };

    const evidence = {
        action: "finalized",
        reason: "settlement_receipt_verified",
        receiptStatus: 1,
        paymentId: "2",
        obligationId: "1",
        chainId: "11155111",
        amountWei: "60280000000000000",
        paymentReason: "reviewer_payment_contract_6",
        author,
        recipient,
        escrowAddress: escrow,
        txHash,
        gasUsed: "44434",
        effectiveGasPriceWei: "971508417",
        gasCostWei: "43168005000978"
    };

    const state = {
        calls: [],
        authors: [{ id: 14 }],
        existing: [],
        latest: [{
            id: "36",
            running_balance_eth:
                "0.074000000000000000",
            running_locked_eth:
                "0.070000000000000000",
            running_available_eth:
                "0.004000000000000000"
        }],
        affectedRows: 1,
        insertFailure: false,
        insertParams: null,
        identifiers: [{
            ledger_transaction_id: "37"
        }]
    };

    const conn = {
        async query(sql, params = []) {
            const q = sql.replace(/\s+/g, " ").trim();

            if (q.includes("FROM authors")) {
                state.calls.push("author_lock");

                assert.deepEqual(params, ["14"]);
                assert.match(q, /FOR UPDATE/);

                return [state.authors];
            }

            if (
                q.includes(
                    "FROM author_escrow_transactions"
                ) &&
                q.includes("WHERE tx_hash = ?")
            ) {
                state.calls.push("duplicate_check");

                assert.deepEqual(params, [txHash]);
                assert.match(q, /FOR UPDATE/);

                return [state.existing];
            }

            if (
                q.includes(
                    "FROM author_escrow_transactions"
                ) &&
                q.includes("WHERE author_id = ?")
            ) {
                state.calls.push("latest_ledger");

                assert.deepEqual(params, ["14"]);
                assert.match(q, /ORDER BY author_escrow_transactions\.id DESC/);
                assert.match(q, /LIMIT 1/);
                assert.match(q, /FOR UPDATE/);

                return [state.latest];
            }

            if (
                q.startsWith(
                    "INSERT INTO author_escrow_transactions"
                )
            ) {
                state.calls.push("insert");

                assert.equal(
                    (q.match(/\?/g) || []).length,
                    params.length
                );

                assert.match(
                    q,
                    /'author_reviewer_contracts'/
                );

                assert.match(q, /'system'/);

                state.insertParams = [...params];

                if (state.insertFailure) {
                    throw new Error(
                        "simulated_ledger_insert_failure"
                    );
                }

                return [{
                    affectedRows: state.affectedRows
                }];
            }

            if (
                q.includes(
                    "CAST(LAST_INSERT_ID() AS CHAR)"
                )
            ) {
                state.calls.push("identifier");

                return [state.identifiers];
            }

            throw new Error("Unexpected SQL: " + q);
        }
    };

    function record() {
        return insertFinalizedLedgerPayment(
            conn,
            { obligation, payment, evidence }
        );
    }

    return {
        obligation,
        payment,
        evidence,
        state,
        record
    };
}

let passed = 0;

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function rejected(f, pattern) {
    await assert.rejects(f.record(), pattern);

    assert.equal(
        f.state.calls.includes("insert"),
        false
    );
}

await test("Valid finalized ledger payment", async () => {
    const f = fixture();
    const r = await f.record();

    assert.equal(r.ledgerTransactionId, "37");
    assert.equal(r.paymentId, "2");
    assert.equal(r.contractId, "6");
    assert.equal(r.authorId, "14");
    assert.equal(r.txHash, txHash);
    assert.equal(r.transactionType, "reviewer_payment");
});

await test("Correct SQL operation ordering", async () => {
    const f = fixture();

    await f.record();

    assert.deepEqual(f.state.calls, [
        "author_lock",
        "duplicate_check",
        "latest_ledger",
        "insert",
        "identifier"
    ]);
});

await test("Exact SQL financial parameters", async () => {
    const f = fixture();

    await f.record();

    assert.deepEqual(
        f.state.insertParams.slice(0, 11),
        [
            "14",
            "reviewer_payment",
            "6",
            "0.060280000000000000",
            "0.000000000000000000",
            "0.060280000000000000",
            "0.000043168005000978",
            "-0.060280000000000000",
            "0.013720000000000000",
            "0.009720000000000000",
            "0.004000000000000000"
        ]
    );

    assert.equal(f.state.insertParams[12], txHash);
    assert.equal(f.state.insertParams[13], recipient);
});

await test("Journal payment classification", async () => {
    const f = fixture();

    f.payment.recipient_role = "journal";
    f.payment.payment_reason =
        "journal_payment_contract_6";
    f.evidence.paymentReason =
        f.payment.payment_reason;

    const r = await f.record();

    assert.equal(r.transactionType, "journal_payment");
});

await test("AR payment classification", async () => {
    const f = fixture();

    f.payment.recipient_role = "ar";
    f.payment.payment_reason = "ar_fee_contract_6";
    f.evidence.paymentReason =
        f.payment.payment_reason;

    const r = await f.record();

    assert.equal(r.transactionType, "ar_payment");
});

await test("Unrecognized payment role rejected", async () => {
    const f = fixture();

    f.payment.recipient_role = "unknown";

    await rejected(
        f,
        /invalid_ledger_payment_role/
    );
});

await test("Unfinalized evidence rejected", async () => {
    const f = fixture();

    f.evidence.action = "wait";

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Reverted receipt rejected", async () => {
    const f = fixture();

    f.evidence.receiptStatus = 0;

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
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

await test("Wrong payment identifier rejected", async () => {
    const f = fixture();

    f.evidence.paymentId = "99";

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Wrong obligation identifier rejected", async () => {
    const f = fixture();

    f.evidence.obligationId = "99";

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Wrong blockchain rejected", async () => {
    const f = fixture();

    f.evidence.chainId = "1";

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Wrong author rejected", async () => {
    const f = fixture();

    f.evidence.author = recipient;

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Wrong recipient rejected", async () => {
    const f = fixture();

    f.evidence.recipient = author;

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Wrong escrow rejected", async () => {
    const f = fixture();

    f.evidence.escrowAddress = author;

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Wrong payment reason rejected", async () => {
    const f = fixture();

    f.evidence.paymentReason = "unrelated_payment";

    await rejected(
        f,
        /ledger_payment_evidence_mismatch/
    );
});

await test("Malformed transaction hash rejected", async () => {
    const f = fixture();

    f.evidence.txHash = "0x1234";

    await rejected(
        f,
        /invalid_ledger_transaction_hash/
    );
});

await test("Unauthorized obligation rejected", async () => {
    const f = fixture();

    f.obligation.status = "awaiting_publication";

    await rejected(
        f,
        /payment_not_ledger_executable/
    );
});

await test("Non-executing payment rejected", async () => {
    const f = fixture();

    f.payment.status = "pending";

    await rejected(
        f,
        /payment_not_ledger_executable/
    );
});

await test("Existing ledger association rejected", async () => {
    const f = fixture();

    f.payment.ledger_transaction_id = "37";

    await rejected(
        f,
        /payment_not_ledger_executable/
    );
});

await test("Missing author rejected", async () => {
    const f = fixture();

    f.state.authors = [];

    await rejected(
        f,
        /ledger_author_not_found/
    );
});

await test("Duplicate transaction requires reconciliation", async () => {
    const f = fixture();

    f.state.existing = [{
        id: "37",
        author_id: "14",
        transaction_type: "reviewer_payment",
        source_id: "6"
    }];

    await rejected(
        f,
        /existing_ledger_payment_requires_reconciliation/
    );
});

await test("Missing ledger rejected", async () => {
    const f = fixture();

    f.state.latest = [];

    await rejected(
        f,
        /escrow_ledger_missing/
    );
});

await test("Historical ten-wei discrepancy rejected", async () => {
    const f = fixture();

    f.state.latest[0].running_available_eth =
        "0.003999999999999990";

    await rejected(
        f,
        /ledger_balance_inconsistent/
    );
});

await test("Insufficient locked funds rejected", async () => {
    const f = fixture();

    f.state.latest[0].running_locked_eth =
        "0.050000000000000000";

    f.state.latest[0].running_available_eth =
        "0.024000000000000000";

    await rejected(
        f,
        /insufficient_locked_balance/
    );
});

await test("Contradictory gas expenditure rejected", async () => {
    const f = fixture();

    f.evidence.gasCostWei = "1";

    await rejected(
        f,
        /ledger_gas_evidence_mismatch/
    );
});

await test("Failed insert propagated", async () => {
    const f = fixture();

    f.state.insertFailure = true;

    await assert.rejects(
        f.record(),
        /simulated_ledger_insert_failure/
    );

    assert.equal(
        f.state.calls.includes("identifier"),
        false
    );
});

await test("Zero affected rows rejected", async () => {
    const f = fixture();

    f.state.affectedRows = 0;

    await assert.rejects(
        f.record(),
        /ledger_payment_insert_failed/
    );
});

await test("Missing inserted identifier rejected", async () => {
    const f = fixture();

    f.state.identifiers = [];

    await assert.rejects(
        f.record(),
        /ledger_identifier_missing/
    );
});

await test("Large ledger identifier preserved exactly", async () => {
    const f = fixture();

    f.state.identifiers = [{
        ledger_transaction_id: "9007199254740993"
    }];

    const r = await f.record();

    assert.equal(
        r.ledgerTransactionId,
        "9007199254740993"
    );
});

await test("Invalid inserted identifier rejected", async () => {
    const f = fixture();

    f.state.identifiers = [{
        ledger_transaction_id: "0"
    }];

    await assert.rejects(
        f.record(),
        /invalid_ledger_transaction_id/
    );
});

await test("Ledger result immutable", async () => {
    const r = await fixture().record();

    assert.equal(Object.isFrozen(r), true);
    assert.equal(Object.isFrozen(r.calculation), true);
});

console.log(
    `ALL ${passed} LEDGER PERSISTENCE TESTS PASSED`
);
