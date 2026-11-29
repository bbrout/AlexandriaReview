import { ethToWeiExact } from "./ledger.js";
import { insertFinalizedLedgerPayment } from "./ledger-persistence.js";
import { validateSignedTransaction } from "./transactions.js";
import { randomUUID } from "node:crypto";
import { getAddress, ZeroAddress } from "ethers";
import { calculateSettlement } from "./amounts.js";

export function createSettlementRepository(db) {
    const pool =
        typeof db.promise === "function"
            ? db.promise()
            : db;

    if (typeof pool.getConnection !== "function") {
        throw new TypeError("Database pool required");
    }

    async function withTransaction(operation) {
        if (typeof operation !== "function") {
            throw new TypeError("Transaction callback required");
        }

        const conn = await pool.getConnection();

        let transactionStarted = false;
        let commitAttempted = false;
        let discardConnection = false;
        let originalSqlMode = null;

        try {
            const [settings] = await conn.query(
                "SELECT @@SESSION.sql_mode AS sql_mode"
            );

            originalSqlMode = settings[0].sql_mode;

            const modes = new Set(
                originalSqlMode.split(",").filter(Boolean)
            );

            modes.add("STRICT_ALL_TABLES");
            modes.add("NO_ENGINE_SUBSTITUTION");

            await conn.query(
                "SET SESSION sql_mode = ?",
                [[...modes].join(",")]
            );

            await conn.beginTransaction();
            transactionStarted = true;

            const result = await operation(conn);

            commitAttempted = true;
            await conn.commit();

            transactionStarted = false;

            return result;

        } catch (err) {
            if (commitAttempted) {
                discardConnection = true;

                const failure = new Error(
                    "settlement_commit_outcome_unknown",
                    { cause: err }
                );

                failure.code =
                    "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN";

                throw failure;
            }

            if (transactionStarted) {
                try {
                    await conn.rollback();
                    transactionStarted = false;
                } catch (rollbackError) {
                    discardConnection = true;

                    throw new AggregateError(
                        [err, rollbackError],
                        "settlement_rollback_failed"
                    );
                }
            } else {
                discardConnection = true;
            }

            throw err;

        } finally {
            if (
                !discardConnection &&
                originalSqlMode !== null
            ) {
                try {
                    await conn.query(
                        "SET SESSION sql_mode = ?",
                        [originalSqlMode]
                    );
                } catch {
                    discardConnection = true;
                }
            }

            if (discardConnection) {
                conn.destroy();
            } else {
                conn.release();
            }
        }
    }

    function validateId(value, name) {
        if (
            typeof value !== "string" ||
            !/^[1-9][0-9]*$/.test(value) ||
            BigInt(value) > 18446744073709551615n
        ) {
            throw new Error("invalid_" + name);
        }

        return value;
    }

    function validateWallet(value) {
        const address = getAddress(value);

        if (address === ZeroAddress) {
            throw new Error("zero_wallet_address");
        }

        return address.toLowerCase();
    }

    async function insertObligation(conn, input) {
        const contractId = validateId(
            input.contractId, "contract_id"
        );

        const rjContractId = validateId(
            input.reviewerJournalContractId,
            "reviewer_journal_contract_id"
        );

        const authorId = validateId(
            input.authorId, "author_id"
        );

        const reviewerId = validateId(
            input.reviewerId, "reviewer_id"
        );

        const journalId = validateId(
            input.journalId, "journal_id"
        );

        const chainId = validateId(
            input.chainId, "chain_id"
        );

        const escrowAddress = validateWallet(
            input.escrowAddress
        );

        const authorWallet = validateWallet(
            input.authorWallet
        );

        const reviewerWallet = validateWallet(
            input.reviewerWallet
        );

        const journalWallet = validateWallet(
            input.journalWallet
        );

        const arWallet = validateWallet(
            input.arWallet
        );

        if (![
            "contract_activation",
            "verified_legacy_contract"
        ].includes(input.termsSource)) {
            throw new Error("invalid_terms_source");
        }

        const amounts = calculateSettlement({
            contractEth: input.contractEth,
            arFeeEth: input.arFeeEth,
            journalPercent: input.journalPercent
        });

        const [contracts] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(author_id AS CHAR) AS author_id,
                CAST(reviewer_id AS CHAR) AS reviewer_id,
                CAST(selected_journal_id AS CHAR)
                    AS selected_journal_id,
                agreed_eth,
                contract_status,
                escrow_locked
            FROM author_reviewer_contracts
            WHERE id = ?
            FOR UPDATE
        `, [contractId]);

        const contract = contracts[0];

        if (!contract) {
            throw new Error("contract_not_found");
        }

        if (
            contract.contract_status !== "active" ||
            Number(contract.escrow_locked) !== 1
        ) {
            throw new Error("contract_not_reserved");
        }

        if (
            contract.author_id !== authorId ||
            contract.reviewer_id !== reviewerId ||
            contract.selected_journal_id !== journalId
        ) {
            throw new Error("contract_identity_mismatch");
        }

        const actualAmounts = calculateSettlement({
            contractEth: contract.agreed_eth,
            arFeeEth: input.arFeeEth,
            journalPercent: input.journalPercent
        });

        if (
            actualAmounts.contractWei !==
            amounts.contractWei
        ) {
            throw new Error("contract_amount_mismatch");
        }

        const [relationships] = await conn.query(`
            SELECT
                CAST(reviewer_id AS CHAR) AS reviewer_id,
                CAST(journal_id AS CHAR) AS journal_id,
                agreed_percent,
                contract_status
            FROM reviewer_journal_contracts
            WHERE id = ?
            FOR UPDATE
        `, [rjContractId]);

        const relationship = relationships[0];

        if (
            !relationship ||
            relationship.contract_status !== "active" ||
            relationship.reviewer_id !== reviewerId ||
            relationship.journal_id !== journalId
        ) {
            throw new Error("journal_contract_mismatch");
        }

        const relationshipAmounts = calculateSettlement({
            contractEth: input.contractEth,
            arFeeEth: input.arFeeEth,
            journalPercent: relationship.agreed_percent
        });

        if (
            relationshipAmounts.journalBps !==
            amounts.journalBps
        ) {
            throw new Error("journal_commission_mismatch");
        }

        const [existing] = await conn.query(`
            SELECT CAST(id AS CHAR) AS id
            FROM settlement_obligations
            WHERE contract_id = ?
            FOR UPDATE
        `, [contractId]);

        if (existing.length !== 0) {
            throw new Error("settlement_obligation_exists");
        }

        await conn.query(`
            INSERT INTO settlement_obligations (
                contract_id,
                reviewer_journal_contract_id,
                author_id,
                reviewer_id,
                journal_id,
                chain_id,
                escrow_address,
                author_wallet,
                contract_wei,
                ar_fee_wei,
                journal_basis_points,
                reviewer_wei,
                journal_wei,
                terms_source,
                status
            ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                'awaiting_publication'
            )
        `, [
            contractId,
            rjContractId,
            authorId,
            reviewerId,
            journalId,
            chainId,
            escrowAddress,
            authorWallet,
            amounts.contractWei.toString(),
            amounts.arWei.toString(),
            amounts.journalBps.toString(),
            amounts.reviewerWei.toString(),
            amounts.journalWei.toString(),
            input.termsSource
        ]);

        const [ids] = await conn.query(`
            SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id
        `);

        const obligationId = ids[0].id;

        const payments = [
            {
                role: "reviewer",
                wallet: reviewerWallet,
                amount: amounts.reviewerWei,
                reason: "reviewer_payment_contract_"
            },
            {
                role: "journal",
                wallet: journalWallet,
                amount: amounts.journalWei,
                reason: "journal_payment_contract_"
            },
            {
                role: "ar",
                wallet: arWallet,
                amount: amounts.arWei,
                reason: "ar_fee_contract_"
            }
        ];

        for (const payment of payments) {
            await conn.query(`
                INSERT INTO settlement_payments (
                    obligation_id,
                    recipient_role,
                    recipient_wallet,
                    amount_wei,
                    payment_reason,
                    status
                ) VALUES (?, ?, ?, ?, ?, ?)
            `, [
                obligationId,
                payment.role,
                payment.wallet,
                payment.amount.toString(),
                payment.reason + contractId,
                payment.amount === 0n
                    ? "not_required"
                    : "pending"
            ]);
        }

        return Object.freeze({
            obligationId,
            contractId,
            amounts
        });
    }

    async function getObligationByContract(conn, contractId) {
        validateId(contractId, "contract_id");

        const [rows] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(contract_id AS CHAR) AS contract_id,
                CAST(reviewer_journal_contract_id AS CHAR)
                    AS reviewer_journal_contract_id,
                CAST(author_id AS CHAR) AS author_id,
                CAST(reviewer_id AS CHAR) AS reviewer_id,
                CAST(journal_id AS CHAR) AS journal_id,
                CAST(chain_id AS CHAR) AS chain_id,
                escrow_address,
                author_wallet,
                contract_wei,
                ar_fee_wei,
                journal_basis_points,
                reviewer_wei,
                journal_wei,
                terms_source,
                status,
                last_error_code,
                last_error_message,
                created_at,
                updated_at,
                settled_at
            FROM settlement_obligations
            WHERE contract_id = ?
            FOR UPDATE
        `, [contractId]);

        if (rows.length === 0) {
            return null;
        }

        const obligation = rows[0];

        const [payments] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(obligation_id AS CHAR) AS obligation_id,
                recipient_role,
                recipient_wallet,
                amount_wei,
                payment_reason,
                status,
                CAST(ledger_transaction_id AS CHAR)
                    AS ledger_transaction_id,
                paid_at
            FROM settlement_payments
            WHERE obligation_id = ?
            ORDER BY id
            FOR UPDATE
        `, [obligation.id]);

        if (payments.length !== 3) {
            throw new Error("settlement_payment_count_mismatch");
        }

        function parseWei(value) {
            if (
                typeof value !== "string" ||
                !/^[0-9]+$/.test(value)
            ) {
                throw new Error("invalid_stored_wei");
            }

            return BigInt(value);
        }

        const contractWei = parseWei(obligation.contract_wei);
        const reviewerWei = parseWei(obligation.reviewer_wei);
        const journalWei = parseWei(obligation.journal_wei);
        const arWei = parseWei(obligation.ar_fee_wei);

        const bps = BigInt(obligation.journal_basis_points);

        if (
            contractWei <= 0n ||
            arWei > contractWei ||
            bps < 0n ||
            bps > 10000n
        ) {
            throw new Error("invalid_stored_financial_terms");
        }

        const distributableWei = contractWei - arWei;

        if (
            journalWei !== distributableWei * bps / 10000n ||
            reviewerWei !== distributableWei - journalWei
        ) {
            throw new Error("stored_commission_mismatch");
        }

        const expected = {
            reviewer: reviewerWei,
            journal: journalWei,
            ar: arWei
        };

        const reasons = {
            reviewer: "reviewer_payment_contract_",
            journal: "journal_payment_contract_",
            ar: "ar_fee_contract_"
        };

        const seen = new Set();
        let totalWei = 0n;

        validateWallet(obligation.author_wallet);
        validateWallet(obligation.escrow_address);

        for (const payment of payments) {
            const role = payment.recipient_role;

            if (
                !Object.hasOwn(expected, role) ||
                seen.has(role)
            ) {
                throw new Error("invalid_payment_role");
            }

            seen.add(role);

            validateWallet(payment.recipient_wallet);

            const amountWei = parseWei(payment.amount_wei);

            if (amountWei !== expected[role]) {
                throw new Error("payment_amount_mismatch");
            }

            if (
                payment.payment_reason !==
                reasons[role] + contractId
            ) {
                throw new Error("payment_reason_mismatch");
            }

            if (
                (amountWei === 0n) !==
                (payment.status === "not_required")
            ) {
                throw new Error("payment_status_mismatch");
            }

            totalWei += amountWei;
        }

        if (totalWei !== contractWei) {
            throw new Error("settlement_conservation_failure");
        }

        if (
            obligation.status === "settled" &&
            payments.some(payment =>
                !["paid", "not_required"].includes(
                    payment.status
                )
            )
        ) {
            throw new Error("incomplete_settled_obligation");
        }

        return Object.freeze({
            obligation: Object.freeze(obligation),
            payments: Object.freeze(
                payments.map(payment => Object.freeze(payment))
            )
        });
    }

    async function authorizeSettlement(conn, contractId) {
        validateId(contractId, "contract_id");

        const [contracts] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(selected_journal_id AS CHAR)
                    AS journal_id,
                CAST(submission_id AS CHAR)
                    AS submission_id,
                contract_status,
                escrow_locked,
                review_outcome
            FROM author_reviewer_contracts
            WHERE id = ?
            FOR UPDATE
        `, [contractId]);

        const contract = contracts[0];

        if (!contract) {
            throw new Error("contract_not_found");
        }

        if (
            contract.contract_status !== "active" ||
            Number(contract.escrow_locked) !== 1
        ) {
            throw new Error("contract_not_reserved");
        }

        if (!["acceptable", "unacceptable"].includes(
            contract.review_outcome
        )) {
            throw new Error("review_not_completed");
        }

        const data = await getObligationByContract(
            conn, contractId
        );

        if (!data) {
            throw new Error("settlement_obligation_not_found");
        }

        const { obligation, payments } = data;

        if (obligation.journal_id !== contract.journal_id) {
            throw new Error("settlement_journal_mismatch");
        }

        if (![
            "awaiting_publication",
            "ready"
        ].includes(obligation.status)) {
            throw new Error("invalid_authorization_state");
        }

        const [jobs] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(journal_id AS CHAR) AS journal_id,
                CAST(ar_submission_id AS CHAR)
                    AS submission_id,
                status,
                milestone,
                remote_submission_id,
                remote_publication_id,
                remote_galley_id,
                remote_galley_file_id,
                remote_issue_id,
                remote_publication_url,
                remote_published_at,
                publication_verified_at,
                package_sha256,
                CAST(package_bytes AS CHAR)
                    AS package_bytes
            FROM publication_jobs
            WHERE contract_id = ?
            FOR UPDATE
        `, [contractId]);

        const job = jobs[0];

        if (!job) {
            throw new Error("publication_job_not_found");
        }

        if (
            job.journal_id !== contract.journal_id ||
            job.submission_id !== contract.submission_id
        ) {
            throw new Error("publication_identity_mismatch");
        }

        if (
            job.status !== "published" ||
            job.milestone !== "publication_verified" ||
            !job.publication_verified_at ||
            !job.remote_published_at ||
            !job.remote_publication_url ||
            !job.remote_submission_id ||
            !job.remote_publication_id ||
            !job.remote_galley_id ||
            !job.remote_galley_file_id ||
            !job.remote_issue_id ||
            !/^[a-f0-9]{64}$/.test(job.package_sha256) ||
            BigInt(job.package_bytes) <= 0n
        ) {
            throw new Error("publication_not_verified");
        }

        const url = new URL(job.remote_publication_url);

        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password
        ) {
            throw new Error("invalid_publication_url");
        }

        if (payments.some(payment =>
            !["pending", "not_required"].includes(
                payment.status
            )
        )) {
            throw new Error("unexpected_payment_state");
        }

        if (obligation.status === "ready") {
            return Object.freeze({
                obligationId: obligation.id,
                publicationJobId: job.id,
                alreadyAuthorized: true
            });
        }

        const [updated] = await conn.query(`
            UPDATE settlement_obligations
            SET status = 'ready',
                last_error_code = NULL,
                last_error_message = NULL
            WHERE id = ?
              AND status = 'awaiting_publication'
        `, [obligation.id]);

        if (updated.affectedRows !== 1) {
            throw new Error("settlement_authorization_failed");
        }

        return Object.freeze({
            obligationId: obligation.id,
            publicationJobId: job.id,
            alreadyAuthorized: false
        });
    }

    async function reserveSigner(conn, input) {
        const contractId = validateId(
            input.contractId, "contract_id"
        );

        const paymentId = validateId(
            input.paymentId, "payment_id"
        );

        const chainId = validateId(
            input.chainId, "chain_id"
        );

        const signerAddress = validateWallet(
            input.signerAddress
        );

        if (
            typeof input.nonce !== "string" ||
            !/^(0|[1-9][0-9]*)$/.test(input.nonce) ||
            BigInt(input.nonce) > 18446744073709551615n
        ) {
            throw new Error("invalid_signer_nonce");
        }

        const leaseSeconds = input.leaseSeconds ?? 300;

        if (
            !Number.isInteger(leaseSeconds) ||
            leaseSeconds < 30 ||
            leaseSeconds > 3600
        ) {
            throw new Error("invalid_signer_lease");
        }

        const [contracts] = await conn.query(`
            SELECT contract_status, escrow_locked
            FROM author_reviewer_contracts
            WHERE id = ?
            FOR UPDATE
        `, [contractId]);

        if (
            contracts.length !== 1 ||
            contracts[0].contract_status !== "active" ||
            Number(contracts[0].escrow_locked) !== 1
        ) {
            throw new Error("contract_not_reserved");
        }

        const data = await getObligationByContract(
            conn, contractId
        );

        if (!data) {
            throw new Error("settlement_obligation_not_found");
        }

        const { obligation, payments } = data;

        if (obligation.chain_id !== chainId) {
            throw new Error("settlement_chain_mismatch");
        }

        if (!["ready", "settling"].includes(
            obligation.status
        )) {
            throw new Error("settlement_not_authorized");
        }

        const payment = payments.find(
            row => row.id === paymentId
        );

        if (!payment) {
            throw new Error("payment_not_found");
        }

        if (!["pending", "executing"].includes(
            payment.status
        )) {
            throw new Error("payment_not_executable");
        }

        await conn.query(`
            INSERT INTO settlement_signers (
                chain_id,
                signer_address
            ) VALUES (?, ?)
            ON DUPLICATE KEY UPDATE
                signer_address = signer_address
        `, [chainId, signerAddress]);

        const [signers] = await conn.query(`
            SELECT
                CAST(active_payment_id AS CHAR)
                    AS active_payment_id,
                CAST(reserved_nonce AS CHAR)
                    AS reserved_nonce,
                lock_token,
                lock_expires_at,
                (
                    lock_expires_at > UTC_TIMESTAMP()
                ) AS lease_active,
                blocked
            FROM settlement_signers
            WHERE chain_id = ?
              AND signer_address = ?
            FOR UPDATE
        `, [chainId, signerAddress]);

        const signer = signers[0];

        if (Number(signer.blocked) === 1) {
            throw new Error("signer_blocked");
        }

        if (
            signer.active_payment_id !== null &&
            signer.active_payment_id !== paymentId
        ) {
            throw new Error("signer_payment_unresolved");
        }

        if (Number(signer.lease_active) === 1) {
            throw new Error("signer_lease_active");
        }

        const recoveryRequired =
            signer.active_payment_id !== null;

        if (
            recoveryRequired &&
            payment.status !== "executing"
        ) {
            throw new Error("signer_payment_state_mismatch");
        }

        if (
            !recoveryRequired &&
            payment.status !== "pending"
        ) {
            throw new Error("missing_signer_reservation");
        }

        const nonce = recoveryRequired
            ? signer.reserved_nonce
            : input.nonce;

        const token = randomUUID();

        await conn.query(`
            UPDATE settlement_signers
            SET active_payment_id = ?,
                reserved_nonce = ?,
                lock_token = ?,
                lock_expires_at = DATE_ADD(
                    UTC_TIMESTAMP(),
                    INTERVAL ? SECOND
                )
            WHERE chain_id = ?
              AND signer_address = ?
        `, [
            paymentId,
            nonce,
            token,
            leaseSeconds,
            chainId,
            signerAddress
        ]);

        await conn.query(`
            UPDATE settlement_payments
            SET status = 'executing'
            WHERE id = ?
        `, [paymentId]);

        await conn.query(`
            UPDATE settlement_obligations
            SET status = 'settling'
            WHERE id = ?
        `, [obligation.id]);

        return Object.freeze({
            contractId,
            obligationId: obligation.id,
            paymentId,
            chainId,
            signerAddress,
            nonce,
            token,
            recoveryRequired
        });
    }

    async function requireOwnedSigner(conn, reservation) {
        const chainId = validateId(
            reservation.chainId, "chain_id"
        );

        const paymentId = validateId(
            reservation.paymentId, "payment_id"
        );

        const signerAddress = validateWallet(
            reservation.signerAddress
        );

        if (
            typeof reservation.token !== "string" ||
            !/^[a-f0-9-]{36}$/.test(reservation.token)
        ) {
            throw new Error("invalid_signer_token");
        }

        const [rows] = await conn.query(`
            SELECT
                CAST(active_payment_id AS CHAR)
                    AS active_payment_id,
                CAST(reserved_nonce AS CHAR)
                    AS reserved_nonce,
                lock_token,
                lock_expires_at,
                (
                    lock_expires_at > UTC_TIMESTAMP()
                ) AS lease_active,
                blocked
            FROM settlement_signers
            WHERE chain_id = ?
              AND signer_address = ?
            FOR UPDATE
        `, [chainId, signerAddress]);

        const signer = rows[0];

        if (!signer) {
            throw new Error("signer_not_found");
        }

        if (Number(signer.blocked) === 1) {
            throw new Error("signer_blocked");
        }

        if (
            signer.active_payment_id !== paymentId ||
            signer.reserved_nonce !== reservation.nonce
        ) {
            throw new Error("signer_reservation_mismatch");
        }

        if (signer.lock_token !== reservation.token) {
            throw new Error("signer_ownership_lost");
        }

        if (Number(signer.lease_active) !== 1) {
            throw new Error("signer_lease_expired");
        }

        return Object.freeze(signer);
    }

    async function renewSignerLease(
        conn,
        reservation,
        leaseSeconds = 300
    ) {
        if (
            !Number.isInteger(leaseSeconds) ||
            leaseSeconds < 30 ||
            leaseSeconds > 3600
        ) {
            throw new Error("invalid_signer_lease");
        }

        await requireOwnedSigner(conn, reservation);

        const [updated] = await conn.query(`
            UPDATE settlement_signers
            SET lock_expires_at = DATE_ADD(
                UTC_TIMESTAMP(),
                INTERVAL ? SECOND
            )
            WHERE chain_id = ?
              AND signer_address = ?
              AND active_payment_id = ?
              AND reserved_nonce = ?
              AND lock_token = ?
              AND lock_expires_at > UTC_TIMESTAMP()
              AND blocked = 0
        `, [
            leaseSeconds,
            reservation.chainId,
            validateWallet(reservation.signerAddress),
            reservation.paymentId,
            reservation.nonce,
            reservation.token
        ]);

        if (updated.affectedRows !== 1) {
            throw new Error("signer_lease_renewal_failed");
        }

        return true;
    }

    async function persistSignedTransaction(
        conn,
        reservation,
        signedTransaction
    ) {
        const contractId = validateId(
            reservation.contractId, "contract_id"
        );

        const [contracts] = await conn.query(`
            SELECT contract_status, escrow_locked
            FROM author_reviewer_contracts
            WHERE id = ?
            FOR UPDATE
        `, [contractId]);

        if (
            contracts.length !== 1 ||
            contracts[0].contract_status !== "active" ||
            Number(contracts[0].escrow_locked) !== 1
        ) {
            throw new Error("contract_not_reserved");
        }

        const data = await getObligationByContract(
            conn, contractId
        );

        if (!data) {
            throw new Error("settlement_obligation_not_found");
        }

        const { obligation, payments } = data;

        const payment = payments.find(
            row => row.id === reservation.paymentId
        );

        if (!payment) {
            throw new Error("payment_not_found");
        }

        await requireOwnedSigner(conn, reservation);

        const validated = validateSignedTransaction({
            signedTransaction,
            reservation,
            obligation,
            payment
        });

        const [attempts] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(payment_id AS CHAR) AS payment_id,
                attempt_number,
                CAST(chain_id AS CHAR) AS chain_id,
                signer_address,
                CAST(nonce AS CHAR) AS nonce,
                tx_hash,
                signed_transaction,
                status
            FROM settlement_transaction_attempts
            WHERE payment_id = ?
            ORDER BY attempt_number
            FOR UPDATE
        `, [payment.id]);

        if (attempts.length > 0) {
            if (attempts.length !== 1) {
                throw new Error(
                    "multiple_transaction_attempts_require_reconciliation"
                );
            }

            const existing = attempts[0];

            if (
                existing.tx_hash !== validated.txHash ||
                existing.signed_transaction.toLowerCase() !==
                    signedTransaction.toLowerCase() ||
                existing.chain_id !== validated.chainId ||
                existing.signer_address.toLowerCase() !==
                    validated.signerAddress ||
                existing.nonce !== validated.nonce
            ) {
                throw new Error(
                    "different_signed_transaction_already_exists"
                );
            }

            if (![
                "signed",
                "broadcast",
                "confirmed"
            ].includes(existing.status)) {
                throw new Error(
                    "transaction_requires_reconciliation"
                );
            }

            return Object.freeze({
                attemptId: existing.id,
                paymentId: payment.id,
                txHash: existing.tx_hash,
                status: existing.status,
                alreadyPersisted: true
            });
        }

        const [nonceConflicts] = await conn.query(`
            SELECT CAST(id AS CHAR) AS id
            FROM settlement_transaction_attempts
            WHERE chain_id = ?
              AND signer_address = ?
              AND nonce = ?
            FOR UPDATE
        `, [
            validated.chainId,
            validated.signerAddress,
            validated.nonce
        ]);

        if (nonceConflicts.length !== 0) {
            throw new Error("signer_nonce_already_recorded");
        }

        await requireOwnedSigner(conn, reservation);

        await conn.query(`
            INSERT INTO settlement_transaction_attempts (
                payment_id,
                attempt_number,
                chain_id,
                signer_address,
                nonce,
                tx_hash,
                signed_transaction,
                gas_limit,
                max_fee_per_gas_wei,
                max_priority_fee_per_gas_wei,
                status
            ) VALUES (
                ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 'signed'
            )
        `, [
            payment.id,
            validated.chainId,
            validated.signerAddress,
            validated.nonce,
            validated.txHash,
            validated.signedTransaction,
            validated.gasLimit,
            validated.maxFeePerGasWei,
            validated.maxPriorityFeePerGasWei
        ]);

        const [ids] = await conn.query(`
            SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id
        `);

        return Object.freeze({
            attemptId: ids[0].id,
            paymentId: payment.id,
            txHash: validated.txHash,
            status: "signed",
            alreadyPersisted: false
        });
    }

    async function getPersistedTransaction(
        conn,
        reservation
    ) {
        const contractId = validateId(
            reservation.contractId, "contract_id"
        );

        const [contracts] = await conn.query(`
            SELECT contract_status, escrow_locked
            FROM author_reviewer_contracts
            WHERE id = ?
            FOR UPDATE
        `, [contractId]);

        if (
            contracts.length !== 1 ||
            contracts[0].contract_status !== "active" ||
            Number(contracts[0].escrow_locked) !== 1
        ) {
            throw new Error("contract_not_reserved");
        }

        const data = await getObligationByContract(
            conn, contractId
        );

        if (!data) {
            throw new Error("settlement_obligation_not_found");
        }

        const { obligation, payments } = data;

        const payment = payments.find(
            row => row.id === reservation.paymentId
        );

        if (!payment) {
            throw new Error("payment_not_found");
        }

        if (
            obligation.status !== "settling" ||
            payment.status !== "executing"
        ) {
            throw new Error("payment_not_executable");
        }

        await requireOwnedSigner(conn, reservation);

        const [attempts] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(payment_id AS CHAR) AS payment_id,
                attempt_number,
                CAST(chain_id AS CHAR) AS chain_id,
                signer_address,
                CAST(nonce AS CHAR) AS nonce,
                tx_hash,
                signed_transaction,
                CAST(gas_limit AS CHAR) AS gas_limit,
                max_fee_per_gas_wei,
                max_priority_fee_per_gas_wei,
                status
            FROM settlement_transaction_attempts
            WHERE payment_id = ?
            ORDER BY attempt_number
            FOR UPDATE
        `, [payment.id]);

        if (attempts.length === 0) {
            return null;
        }

        if (attempts.length !== 1) {
            throw new Error(
                "multiple_transaction_attempts_require_reconciliation"
            );
        }

        const attempt = attempts[0];

        const validated = validateSignedTransaction({
            signedTransaction: attempt.signed_transaction,
            reservation,
            obligation,
            payment
        });

        if (
            attempt.attempt_number !== 1 ||
            attempt.payment_id !== payment.id ||
            attempt.tx_hash !== validated.txHash ||
            attempt.chain_id !== validated.chainId ||
            attempt.signer_address.toLowerCase() !==
                validated.signerAddress ||
            attempt.nonce !== validated.nonce ||
            attempt.gas_limit !== validated.gasLimit ||
            attempt.max_fee_per_gas_wei !==
                validated.maxFeePerGasWei ||
            attempt.max_priority_fee_per_gas_wei !==
                validated.maxPriorityFeePerGasWei
        ) {
            throw new Error(
                "persisted_transaction_integrity_failure"
            );
        }

        await requireOwnedSigner(conn, reservation);

        return Object.freeze({
            attemptId: attempt.id,
            paymentId: payment.id,
            txHash: validated.txHash,
            signedTransaction: validated.signedTransaction,
            chainId: validated.chainId,
            signerAddress: validated.signerAddress,
            nonce: validated.nonce,
            gasLimit: validated.gasLimit,
            maxFeePerGasWei: validated.maxFeePerGasWei,
            maxPriorityFeePerGasWei:
                validated.maxPriorityFeePerGasWei,
            maximumGasCostWei:
                validated.maximumGasCostWei,
            status: attempt.status,
            broadcastCandidate: [
                "signed",
                "broadcast"
            ].includes(attempt.status)
        });
    }




    async function reconcilePaymentCompletion(
        conn,
        reservation,
        evidence
    ) {
        const contractId = validateId(
            reservation.contractId,
            "contract_id"
        );

        const paymentId = validateId(
            reservation.paymentId,
            "payment_id"
        );

        function result(action, reason, extra = {}) {
            return Object.freeze({
                action,
                reason,
                contractId,
                paymentId,
                ...extra
            });
        }

        function validHash(value) {
            return (
                typeof value === "string" &&
                /^0x[a-fA-F0-9]{64}$/.test(value)
            );
        }

        function sameHash(a, b) {
            return (
                validHash(a) &&
                validHash(b) &&
                a.toLowerCase() === b.toLowerCase()
            );
        }

        if (
            !evidence ||
            evidence.action !== "finalized" ||
            evidence.reason !==
                "settlement_receipt_verified" ||
            evidence.receiptStatus !== 1 ||
            evidence.paymentId !== paymentId ||
            evidence.obligationId !==
                reservation.obligationId ||
            evidence.chainId !== reservation.chainId ||
            evidence.nonce !== reservation.nonce ||
            !validHash(evidence.txHash) ||
            !validHash(evidence.blockHash)
        ) {
            return result(
                "blocked",
                "invalid_recovery_evidence"
            );
        }

        const [owners] = await conn.query(`
            SELECT
                CAST(author_id AS CHAR) AS author_id
            FROM settlement_obligations
            WHERE contract_id = ?
        `, [contractId]);

        if (owners.length !== 1) {
            return result(
                "blocked",
                "recovery_obligation_missing"
            );
        }

        const authorId = validateId(
            owners[0].author_id,
            "author_id"
        );

        const [authors] = await conn.query(`
            SELECT id
            FROM authors
            WHERE id = ?
            FOR UPDATE
        `, [authorId]);

        if (authors.length !== 1) {
            return result(
                "blocked",
                "recovery_author_missing"
            );
        }

        const [contracts] = await conn.query(`
            SELECT contract_status, escrow_locked
            FROM author_reviewer_contracts
            WHERE id = ?
            FOR UPDATE
        `, [contractId]);

        if (contracts.length !== 1) {
            return result(
                "blocked",
                "recovery_contract_missing"
            );
        }

        const data = await getObligationByContract(
            conn,
            contractId
        );

        if (!data) {
            return result(
                "blocked",
                "recovery_obligation_missing"
            );
        }

        const { obligation, payments } = data;

        const payment = payments.find(
            row => row.id === paymentId
        );

        if (
            !payment ||
            obligation.id !==
                reservation.obligationId ||
            obligation.author_id !== authorId ||
            obligation.chain_id !==
                reservation.chainId ||
            payment.amount_wei !== evidence.amountWei ||
            payment.payment_reason !==
                evidence.paymentReason ||
            validateWallet(obligation.author_wallet) !==
                validateWallet(evidence.author) ||
            validateWallet(payment.recipient_wallet) !==
                validateWallet(evidence.recipient) ||
            validateWallet(obligation.escrow_address) !==
                validateWallet(evidence.escrowAddress)
        ) {
            return result(
                "blocked",
                "recovery_payment_identity_mismatch"
            );
        }

        const [signers] = await conn.query(`
            SELECT
                CAST(active_payment_id AS CHAR)
                    AS active_payment_id,
                CAST(reserved_nonce AS CHAR)
                    AS reserved_nonce,
                blocked
            FROM settlement_signers
            WHERE chain_id = ?
              AND signer_address = ?
            FOR UPDATE
        `, [
            reservation.chainId,
            validateWallet(reservation.signerAddress)
        ]);

        if (signers.length !== 1) {
            return result(
                "blocked",
                "recovery_signer_missing"
            );
        }

        const signerRow = signers[0];

        const [attempts] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(payment_id AS CHAR) AS payment_id,
                attempt_number,
                CAST(chain_id AS CHAR) AS chain_id,
                signer_address,
                CAST(nonce AS CHAR) AS nonce,
                tx_hash,
                signed_transaction,
                CAST(gas_limit AS CHAR) AS gas_limit,
                max_fee_per_gas_wei,
                max_priority_fee_per_gas_wei,
                status,
                CAST(receipt_block_number AS CHAR)
                    AS receipt_block_number,
                receipt_block_hash,
                CAST(finalized_block_number AS CHAR)
                    AS finalized_block_number,
                finalized_block_hash,
                receipt_log_index,
                CAST(gas_used AS CHAR) AS gas_used,
                effective_gas_price_wei
            FROM settlement_transaction_attempts
            WHERE payment_id = ?
            ORDER BY attempt_number
            FOR UPDATE
        `, [paymentId]);

        if (attempts.length !== 1) {
            return result(
                "blocked",
                "recovery_attempt_count_mismatch"
            );
        }

        const attempt = attempts[0];

        // The signed transaction validator expects
        // the original execution-stage statuses.
        // These copies are used solely to validate
        // historical transaction identity.

        let validated;

        try {
            validated = validateSignedTransaction({
                signedTransaction:
                    attempt.signed_transaction,
                reservation,
                obligation: {
                    ...obligation,
                    status: "settling"
                },
                payment: {
                    ...payment,
                    status: "executing"
                }
            });
        } catch {
            return result(
                "blocked",
                "recovery_signed_transaction_invalid"
            );
        }

        if (
            attempt.attempt_number !== 1 ||
            attempt.payment_id !== paymentId ||
            attempt.chain_id !== validated.chainId ||
            attempt.nonce !== validated.nonce ||
            validateWallet(attempt.signer_address) !==
                validated.signerAddress ||
            validateWallet(evidence.signerAddress) !==
                validated.signerAddress ||
            !sameHash(attempt.tx_hash, validated.txHash) ||
            !sameHash(evidence.txHash, validated.txHash) ||
            attempt.gas_limit !== validated.gasLimit ||
            attempt.max_fee_per_gas_wei !==
                validated.maxFeePerGasWei ||
            attempt.max_priority_fee_per_gas_wei !==
                validated.maxPriorityFeePerGasWei
        ) {
            return result(
                "blocked",
                "recovery_transaction_identity_mismatch"
            );
        }

        const [ledgerRows] = await conn.query(`
            SELECT
                CAST(id AS CHAR) AS id,
                CAST(author_id AS CHAR) AS author_id,
                transaction_type,
                source_table,
                CAST(source_id AS CHAR) AS source_id,
                debit_eth,
                credit_eth,
                gross_eth,
                gas_eth,
                lock_delta_eth,
                running_balance_eth,
                running_locked_eth,
                running_available_eth,
                tx_hash,
                wallet_address
            FROM author_escrow_transactions
            WHERE tx_hash = ?
            FOR UPDATE
        `, [validated.txHash]);

        if (payment.status === "paid") {
            if (
                !["settling", "settled"]
                    .includes(obligation.status) ||
                attempt.status !== "finalized" ||
                ledgerRows.length !== 1 ||
                !payment.ledger_transaction_id ||
                signerRow.active_payment_id === paymentId
            ) {
                return result(
                    "blocked",
                    "recovery_completed_state_inconsistent"
                );
            }

            const ledger = ledgerRows[0];

            const transactionTypes = {
                reviewer: "reviewer_payment",
                journal: "journal_payment",
                ar: "ar_payment"
            };

            if (
                ledger.id !==
                    payment.ledger_transaction_id ||
                ledger.author_id !== authorId ||
                ledger.transaction_type !==
                    transactionTypes[payment.recipient_role] ||
                ledger.source_table !==
                    "author_reviewer_contracts" ||
                ledger.source_id !== contractId ||
                !sameHash(
                    ledger.tx_hash,
                    validated.txHash
                ) ||
                validateWallet(ledger.wallet_address) !==
                    validateWallet(payment.recipient_wallet)
            ) {
                return result(
                    "blocked",
                    "recovery_ledger_identity_mismatch"
                );
            }

            if (
                !Number.isSafeInteger(
                    evidence.finalizedBlockNumber
                ) ||
                evidence.finalizedBlockNumber <
                    evidence.blockNumber ||
                typeof evidence.finalizedBlockHash !==
                    "string" ||
                !/^0x[0-9a-fA-F]{64}$/.test(
                    evidence.finalizedBlockHash
                )
            ) {
                return result(
                    "blocked",
                    "recovery_invalid_finality_evidence"
                );
            }

            if (
                typeof attempt.finalized_block_number !==
                    "string" ||
                !/^(0|[1-9][0-9]*)$/.test(
                    attempt.finalized_block_number
                ) ||
                typeof attempt.finalized_block_hash !==
                    "string" ||
                !/^0x[0-9a-fA-F]{64}$/.test(
                    attempt.finalized_block_hash
                )
            ) {
                return result(
                    "blocked",
                    "recovery_missing_or_invalid_finality_anchor"
                );
            }

            const storedFinalityBlock = BigInt(
                attempt.finalized_block_number
            );

            const observedFinalityBlock = BigInt(
                evidence.finalizedBlockNumber
            );

            if (
                storedFinalityBlock <
                    BigInt(evidence.blockNumber) ||
                observedFinalityBlock <
                    storedFinalityBlock
            ) {
                return result(
                    "blocked",
                    "recovery_finality_block_order_mismatch"
                );
            }

            if (
                observedFinalityBlock ===
                    storedFinalityBlock &&
                !sameHash(
                    attempt.finalized_block_hash,
                    evidence.finalizedBlockHash
                )
            ) {
                return result(
                    "blocked",
                    "recovery_finality_hash_mismatch"
                );
            }

            if (
                observedFinalityBlock >
                    storedFinalityBlock
            ) {
                const historical =
                    evidence.historicalFinality;

                if (
                    !historical ||
                    historical.action !==
                        "historical_finality_verified"
                ) {
                    return result(
                        "blocked",
                        "recovery_historical_anchor_verification_required"
                    );
                }

                if (
                    historical.chainId !==
                        reservation.chainId ||
                    !Number.isSafeInteger(
                        historical.finalizedBlockNumber
                    ) ||
                    historical.finalizedBlockNumber < 0 ||
                    BigInt(
                        historical.finalizedBlockNumber
                    ) !== storedFinalityBlock ||
                    typeof historical.finalizedBlockHash !==
                        "string" ||
                    !sameHash(
                        historical.finalizedBlockHash,
                        attempt.finalized_block_hash
                    )
                ) {
                    return result(
                        "blocked",
                        "recovery_historical_anchor_mismatch"
                    );
                }

                if (
                    !Number.isSafeInteger(
                        historical.observedFinalizedBlockNumber
                    ) ||
                    historical.observedFinalizedBlockNumber < 0 ||
                    BigInt(
                        historical.observedFinalizedBlockNumber
                    ) < observedFinalityBlock ||
                    typeof historical.observedFinalizedBlockHash !==
                        "string" ||
                    !/^0x[0-9a-fA-F]{64}$/.test(
                        historical.observedFinalizedBlockHash
                    )
                ) {
                    return result(
                        "blocked",
                        "recovery_historical_observation_invalid"
                    );
                }

                if (
                    BigInt(
                        historical.observedFinalizedBlockNumber
                    ) === observedFinalityBlock &&
                    !sameHash(
                        historical.observedFinalizedBlockHash,
                        evidence.finalizedBlockHash
                    )
                ) {
                    return result(
                        "blocked",
                        "recovery_historical_observation_mismatch"
                    );
                }
            }

            if (
                attempt.receipt_block_number !==
                    String(evidence.blockNumber) ||
                !sameHash(
                    attempt.receipt_block_hash,
                    evidence.blockHash
                ) ||
                attempt.receipt_log_index !==
                    evidence.logIndex ||
                attempt.gas_used !== evidence.gasUsed ||
                attempt.effective_gas_price_wei !==
                    evidence.effectiveGasPriceWei
            ) {
                return result(
                    "blocked",
                    "recovery_receipt_mismatch"
                );
            }

            try {
                const amount = BigInt(payment.amount_wei);
                const gasUsed = BigInt(evidence.gasUsed);
                const gasPrice = BigInt(
                    evidence.effectiveGasPriceWei
                );

                const gasCost = gasUsed * gasPrice;

                if (
                    amount <= 0n ||
                    gasUsed <= 0n ||
                    gasPrice < 0n ||
                    gasUsed > BigInt(validated.gasLimit) ||
                    gasPrice >
                        BigInt(validated.maxFeePerGasWei) ||
                    gasCost !== BigInt(evidence.gasCostWei) ||
                    gasCost >
                        BigInt(validated.maximumGasCostWei) ||
                    ethToWeiExact(ledger.debit_eth) !==
                        amount ||
                    ethToWeiExact(ledger.credit_eth) !==
                        0n ||
                    ethToWeiExact(ledger.gross_eth) !==
                        amount ||
                    ethToWeiExact(ledger.gas_eth) !==
                        gasCost ||
                    ethToWeiExact(ledger.lock_delta_eth) !==
                        -amount ||
                    ethToWeiExact(
                        ledger.running_balance_eth
                    ) -
                    ethToWeiExact(
                        ledger.running_locked_eth
                    ) !==
                    ethToWeiExact(
                        ledger.running_available_eth
                    )
                ) {
                    return result(
                        "blocked",
                        "recovery_ledger_amount_mismatch"
                    );
                }
            } catch {
                return result(
                    "blocked",
                    "recovery_ledger_amount_invalid"
                );
            }

            return result(
                "completed",
                "payment_completion_already_committed",
                {
                    obligationId: obligation.id,
                    attemptId: attempt.id,
                    ledgerTransactionId: ledger.id,
                    txHash: validated.txHash
                }
            );
        }

        if (
            payment.status === "executing" &&
            obligation.status === "settling" &&
            contracts[0].contract_status === "active" &&
            Number(contracts[0].escrow_locked) === 1 &&
            payment.ledger_transaction_id === null &&
            ledgerRows.length === 0 &&
            ["signed", "broadcast", "confirmed"]
                .includes(attempt.status) &&
            signerRow.active_payment_id === paymentId &&
            signerRow.reserved_nonce === reservation.nonce &&
            Number(signerRow.blocked) === 0
        ) {
            return result(
                "incomplete",
                "payment_completion_not_committed",
                {
                    obligationId: obligation.id,
                    attemptId: attempt.id,
                    txHash: validated.txHash,
                    requiresFreshReceiptVerification: true,
                    requiresSignerLease: true
                }
            );
        }

        return result(
            "blocked",
            "recovery_payment_state_inconsistent"
        );
    }

    async function completeFinalizedPayment(
        conn,
        reservation,
        evidence
    ) {
        const contractId = validateId(
            reservation.contractId,
            "contract_id"
        );

        const paymentId = validateId(
            reservation.paymentId,
            "payment_id"
        );

        if (
            !evidence ||
            evidence.action !== "finalized" ||
            evidence.reason !==
                "settlement_receipt_verified" ||
            evidence.receiptStatus !== 1
        ) {
            throw new Error(
                "payment_finality_not_verified"
            );
        }

        function validHash(value) {
            return (
                typeof value === "string" &&
                /^0x[a-fA-F0-9]{64}$/.test(value)
            );
        }

        function validInteger(value) {
            return (
                typeof value === "string" &&
                /^(0|[1-9][0-9]*)$/.test(value)
            );
        }

        function validBlockNumber(value) {
            return (
                Number.isSafeInteger(value) &&
                value >= 0
            );
        }

        if (
            !validHash(evidence.txHash) ||
            !validHash(evidence.blockHash) ||
            !validHash(evidence.finalizedBlockHash) ||
            !validBlockNumber(evidence.blockNumber) ||
            !validBlockNumber(
                evidence.finalizedBlockNumber
            ) ||
            evidence.finalizedBlockNumber <
                evidence.blockNumber ||
            !validBlockNumber(evidence.logIndex) ||
            evidence.logIndex > 4294967295 ||
            !validInteger(evidence.gasUsed) ||
            !validInteger(
                evidence.effectiveGasPriceWei
            ) ||
            !validInteger(evidence.gasCostWei)
        ) {
            throw new Error(
                "invalid_finalized_payment_evidence"
            );
        }

        if (
            evidence.paymentId !== paymentId ||
            evidence.obligationId !==
                reservation.obligationId ||
            evidence.chainId !== reservation.chainId ||
            evidence.nonce !== reservation.nonce ||
            validateWallet(evidence.signerAddress) !==
                validateWallet(
                    reservation.signerAddress
                )
        ) {
            throw new Error(
                "finalized_payment_reservation_mismatch"
            );
        }

        // Identify the author before acquiring financial
        // locks. Revalidate this identity under lock.

        const [owners] = await conn.query(`
            SELECT
                CAST(author_id AS CHAR) AS author_id
            FROM settlement_obligations
            WHERE contract_id = ?
        `, [contractId]);

        if (owners.length !== 1) {
            throw new Error(
                "settlement_obligation_not_found"
            );
        }

        const authorId = validateId(
            owners[0].author_id,
            "author_id"
        );

        // Serialize financial writes for this author.

        const [authors] = await conn.query(`
            SELECT id
            FROM authors
            WHERE id = ?
            FOR UPDATE
        `, [authorId]);

        if (authors.length !== 1) {
            throw new Error(
                "ledger_author_not_found"
            );
        }

        // This existing repository function locks the
        // contract, obligation, payments and signer,
        // then validates the persisted signed bytes.

        const persisted =
            await getPersistedTransaction(
                conn,
                reservation
            );

        if (!persisted) {
            throw new Error(
                "persisted_transaction_missing"
            );
        }

        if (
            !["signed", "broadcast", "confirmed"]
                .includes(persisted.status) ||
            persisted.paymentId !== paymentId ||
            persisted.txHash.toLowerCase() !==
                evidence.txHash.toLowerCase() ||
            persisted.chainId !== evidence.chainId ||
            persisted.nonce !== evidence.nonce ||
            persisted.signerAddress !==
                validateWallet(evidence.signerAddress)
        ) {
            throw new Error(
                "finalized_transaction_integrity_mismatch"
            );
        }

        const gasUsed = BigInt(evidence.gasUsed);

        const gasPrice = BigInt(
            evidence.effectiveGasPriceWei
        );

        const gasCost = BigInt(evidence.gasCostWei);

        if (
            gasUsed === 0n ||
            gasUsed > BigInt(persisted.gasLimit) ||
            gasPrice >
                BigInt(persisted.maxFeePerGasWei) ||
            gasCost !== gasUsed * gasPrice ||
            gasCost >
                BigInt(persisted.maximumGasCostWei)
        ) {
            throw new Error(
                "finalized_transaction_gas_mismatch"
            );
        }

        const data = await getObligationByContract(
            conn,
            contractId
        );

        if (!data) {
            throw new Error(
                "settlement_obligation_not_found"
            );
        }

        const { obligation, payments } = data;

        if (
            obligation.author_id !== authorId ||
            obligation.id !==
                reservation.obligationId ||
            obligation.status !== "settling"
        ) {
            throw new Error(
                "settlement_obligation_changed"
            );
        }

        const payment = payments.find(
            row => row.id === paymentId
        );

        if (!payment) {
            throw new Error("payment_not_found");
        }

        await requireOwnedSigner(
            conn,
            reservation
        );

        // Insert the financial ledger deduction.

        const ledger =
            await insertFinalizedLedgerPayment(
                conn,
                {
                    obligation,
                    payment,
                    evidence
                }
            );

        // Persist the finalized blockchain receipt.

        const [attemptUpdated] = await conn.query(`
            UPDATE settlement_transaction_attempts
            SET
                status = 'finalized',
                receipt_block_number = ?,
                receipt_block_hash = ?,
                finalized_block_number = ?,
                finalized_block_hash = ?,
                receipt_log_index = ?,
                gas_used = ?,
                effective_gas_price_wei = ?,
                confirmed_at = COALESCE(
                    confirmed_at,
                    CURRENT_TIMESTAMP
                ),
                finalized_at = CURRENT_TIMESTAMP,
                last_error_code = NULL,
                last_error_message = NULL
            WHERE id = ?
              AND payment_id = ?
              AND chain_id = ?
              AND tx_hash = ?
              AND status IN (
                  'signed',
                  'broadcast',
                  'confirmed'
              )
        `, [
            evidence.blockNumber.toString(),
            evidence.blockHash.toLowerCase(),
            evidence.finalizedBlockNumber.toString(),
            evidence.finalizedBlockHash.toLowerCase(),
            evidence.logIndex,
            evidence.gasUsed,
            evidence.effectiveGasPriceWei,
            persisted.attemptId,
            paymentId,
            persisted.chainId,
            persisted.txHash
        ]);

        if (attemptUpdated.affectedRows !== 1) {
            throw new Error(
                "finalized_attempt_update_failed"
            );
        }

        // Associate the ledger entry with the payment.

        const [paymentUpdated] = await conn.query(`
            UPDATE settlement_payments
            SET
                status = 'paid',
                ledger_transaction_id = ?,
                paid_at = CURRENT_TIMESTAMP
            WHERE id = ?
              AND obligation_id = ?
              AND status = 'executing'
              AND ledger_transaction_id IS NULL
        `, [
            ledger.ledgerTransactionId,
            paymentId,
            obligation.id
        ]);

        if (paymentUpdated.affectedRows !== 1) {
            throw new Error(
                "settlement_payment_update_failed"
            );
        }

        // Confirm that the worker still owns the signer.

        await requireOwnedSigner(
            conn,
            reservation
        );

        // Release the signer only after the ledger,
        // receipt and payment records have been updated.

        const [signerUpdated] = await conn.query(`
            UPDATE settlement_signers
            SET
                active_payment_id = NULL,
                reserved_nonce = NULL,
                lock_token = NULL,
                lock_expires_at = NULL
            WHERE chain_id = ?
              AND signer_address = ?
              AND active_payment_id = ?
              AND reserved_nonce = ?
              AND lock_token = ?
              AND lock_expires_at > UTC_TIMESTAMP()
              AND blocked = 0
        `, [
            reservation.chainId,
            validateWallet(
                reservation.signerAddress
            ),
            paymentId,
            reservation.nonce,
            reservation.token
        ]);

        if (signerUpdated.affectedRows !== 1) {
            throw new Error(
                "settlement_signer_release_failed"
            );
        }

        return Object.freeze({
            status: "paid",
            contractId,
            obligationId: obligation.id,
            paymentId,
            attemptId: persisted.attemptId,
            ledgerTransactionId:
                ledger.ledgerTransactionId,
            txHash: persisted.txHash,
            amountWei: evidence.amountWei,
            gasCostWei: evidence.gasCostWei,
            signerReleased: true
        });
    }

    async function recordBroadcastAcknowledgement(
        conn,
        reservation,
        acknowledgement
    ) {
        if (
            !acknowledgement ||
            acknowledgement.action !== "broadcast" ||
            acknowledgement.reason !==
                "persisted_transaction_submitted"
        ) {
            throw new Error(
                "invalid_broadcast_acknowledgement"
            );
        }

        const persisted = await getPersistedTransaction(
            conn,
            reservation
        );

        if (!persisted) {
            throw new Error(
                "persisted_transaction_missing"
            );
        }

        if (
            acknowledgement.attemptId !==
                persisted.attemptId ||
            acknowledgement.paymentId !==
                persisted.paymentId ||
            typeof acknowledgement.txHash !== "string" ||
            acknowledgement.txHash.toLowerCase() !==
                persisted.txHash.toLowerCase()
        ) {
            throw new Error(
                "broadcast_acknowledgement_mismatch"
            );
        }

        if (![
            "signed",
            "broadcast"
        ].includes(persisted.status)) {
            throw new Error(
                "transaction_not_acknowledgeable"
            );
        }

        await requireOwnedSigner(conn, reservation);

        if (persisted.status === "broadcast") {
            return Object.freeze({
                attemptId: persisted.attemptId,
                paymentId: persisted.paymentId,
                txHash: persisted.txHash,
                status: "broadcast",
                alreadyRecorded: true
            });
        }

        const [updated] = await conn.query(`
            UPDATE settlement_transaction_attempts
            SET
                status = 'broadcast',
                broadcast_at = COALESCE(
                    broadcast_at,
                    CURRENT_TIMESTAMP
                ),
                last_error_code = NULL,
                last_error_message = NULL
            WHERE id = ?
              AND payment_id = ?
              AND chain_id = ?
              AND tx_hash = ?
              AND status = 'signed'
        `, [
            persisted.attemptId,
            persisted.paymentId,
            persisted.chainId,
            persisted.txHash
        ]);

        if (updated.affectedRows !== 1) {
            throw new Error(
                "broadcast_acknowledgement_update_failed"
            );
        }

        return Object.freeze({
            attemptId: persisted.attemptId,
            paymentId: persisted.paymentId,
            txHash: persisted.txHash,
            status: "broadcast",
            alreadyRecorded: false
        });
    }

    return Object.freeze({
        withTransaction,
        insertObligation,
        getObligationByContract,
        authorizeSettlement,
        reserveSigner,
        requireOwnedSigner,
        renewSignerLease,
        persistSignedTransaction,
        getPersistedTransaction,
        recordBroadcastAcknowledgement,
        completeFinalizedPayment,
        reconcilePaymentCompletion
    });
}
