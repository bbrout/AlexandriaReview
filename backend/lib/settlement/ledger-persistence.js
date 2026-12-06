import {
    calculateLedgerPayment
} from "./ledger.js";

import { getAddress } from "ethers";

export async function insertFinalizedLedgerPayment(
    conn,
    { obligation, payment, evidence }
) {
    function requireId(value, name) {
        if (
            typeof value !== "string" ||
            !/^[1-9][0-9]*$/.test(value)
        ) {
            throw new Error("invalid_" + name);
        }

        return value;
    }

    function address(value) {
        return getAddress(value).toLowerCase();
    }

    const authorId = requireId(
        obligation.author_id,
        "author_id"
    );

    const contractId = requireId(
        obligation.contract_id,
        "contract_id"
    );

    const paymentId = requireId(
        payment.id,
        "payment_id"
    );

    const obligationId = requireId(
        obligation.id,
        "obligation_id"
    );

    if (
        obligation.status !== "settling" ||
        payment.status !== "executing" ||
        payment.obligation_id !== obligationId ||
        payment.ledger_transaction_id !== null
    ) {
        throw new Error("payment_not_ledger_executable");
    }

    if (
        evidence.action !== "finalized" ||
        evidence.reason !==
            "settlement_receipt_verified" ||
        evidence.receiptStatus !== 1 ||
        evidence.paymentId !== paymentId ||
        evidence.obligationId !== obligationId ||
        evidence.chainId !== obligation.chain_id ||
        evidence.amountWei !== payment.amount_wei ||
        evidence.paymentReason !== payment.payment_reason ||
        address(evidence.author) !==
            address(obligation.author_wallet) ||
        address(evidence.recipient) !==
            address(payment.recipient_wallet) ||
        address(evidence.escrowAddress) !==
            address(obligation.escrow_address)
    ) {
        throw new Error("ledger_payment_evidence_mismatch");
    }

    if (
        typeof evidence.txHash !== "string" ||
        !/^0x[a-fA-F0-9]{64}$/.test(evidence.txHash)
    ) {
        throw new Error("invalid_ledger_transaction_hash");
    }

    const txHash = evidence.txHash.toLowerCase();

    const transactionTypes = {
        reviewer: "reviewer_payment",
        journal: "journal_payment",
        ar: "ar_payment"
    };

    if (
        !Object.hasOwn(
            transactionTypes,
            payment.recipient_role
        )
    ) {
        throw new Error("invalid_ledger_payment_role");
    }

    const transactionType =
        transactionTypes[payment.recipient_role];

    const [authors] = await conn.query(`
        SELECT id
        FROM authors
        WHERE id = ?
        FOR UPDATE
    `, [authorId]);

    if (authors.length !== 1) {
        throw new Error("ledger_author_not_found");
    }

    const [existing] = await conn.query(`
        SELECT
            CAST(id AS CHAR) AS id,
            CAST(author_id AS CHAR) AS author_id,
            transaction_type,
            CAST(source_id AS CHAR) AS source_id
        FROM author_escrow_transactions
        WHERE tx_hash = ?
        FOR UPDATE
    `, [txHash]);

    if (existing.length !== 0) {
        throw new Error(
            "existing_ledger_payment_requires_reconciliation"
        );
    }

    const [latest] = await conn.query(`
        SELECT
            CAST(id AS CHAR) AS id,
            running_balance_eth,
            running_locked_eth,
            running_available_eth
        FROM author_escrow_transactions
        WHERE author_id = ?
        ORDER BY author_escrow_transactions.id DESC
        LIMIT 1
        FOR UPDATE
    `, [authorId]);

    if (latest.length !== 1) {
        throw new Error("escrow_ledger_missing");
    }

    const calculation = calculateLedgerPayment({
        balanceEth: latest[0].running_balance_eth,
        lockedEth: latest[0].running_locked_eth,
        availableEth: latest[0].running_available_eth,
        amountWei: evidence.amountWei,
        gasUsed: evidence.gasUsed,
        effectiveGasPriceWei:
            evidence.effectiveGasPriceWei
    });

    if (
        calculation.gasCostWei !==
        evidence.gasCostWei
    ) {
        throw new Error("ledger_gas_evidence_mismatch");
    }

    const [inserted] = await conn.query(`
        INSERT INTO author_escrow_transactions (
            author_id,
            transaction_at,
            created_by,
            transaction_type,
            source_table,
            source_id,
            debit_eth,
            credit_eth,
            gross_eth,
            gas_eth,
            lock_delta_eth,
            running_balance_eth,
            running_locked_eth,
            running_available_eth,
            notes,
            tx_hash,
            wallet_address
        ) VALUES (
            ?, NOW(), 'system', ?,
            'author_reviewer_contracts', ?,
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
    `, [
        authorId,
        transactionType,
        contractId,
        calculation.debitEth,
        calculation.creditEth,
        calculation.grossEth,
        calculation.gasEth,
        calculation.lockDeltaEth,
        calculation.runningBalanceEth,
        calculation.runningLockedEth,
        calculation.runningAvailableEth,
        `Finalized ${transactionType} for published contract ${contractId}; settlement payment ${paymentId}`,
        txHash,
        address(payment.recipient_wallet)
    ]);

    if (inserted.affectedRows !== 1) {
        throw new Error("ledger_payment_insert_failed");
    }

    const [identifiers] = await conn.query(`
        SELECT CAST(LAST_INSERT_ID() AS CHAR)
            AS ledger_transaction_id
    `);

    if (identifiers.length !== 1) {
        throw new Error("ledger_identifier_missing");
    }

    const ledgerTransactionId = requireId(
        identifiers[0].ledger_transaction_id,
        "ledger_transaction_id"
    );

    return Object.freeze({
        ledgerTransactionId,
        paymentId,
        obligationId,
        contractId,
        authorId,
        txHash,
        transactionType,
        calculation
    });
}
