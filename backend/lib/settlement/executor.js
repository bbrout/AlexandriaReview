/**
 * Restartable settlement executor.
 *
 * Each invocation performs a bounded unit of work.
 * Durable repository state determines the next operation.
 *
 * No database transaction may remain open during
 * blockchain communication.
 */

import { getAddress } from "ethers";

import {
    prepareDurableTransaction
} from "./signing.js";

import {
    broadcastPersistedTransaction
} from "./broadcast.js";

import {
    verifySettlementReceipt
} from "./blockchain.js";

export async function executeSettlementStep({
    repository,
    contractId,
    financial = null
}) {
    if (
        typeof contractId !== "string" ||
        !/^[1-9][0-9]*$/.test(contractId)
    ) {
        throw new Error("invalid_contract_id");
    }

    for (const method of [
        "withTransaction",
        "getSettlementExecutionState",
        "authorizeSettlement",
        "completeSettlementObligation"
    ]) {
        if (typeof repository?.[method] !== "function") {
            throw new Error(
                "executor_repository_method_missing:" +
                method
            );
        }
    }

    function result(action, reason, extra = {}) {
        return Object.freeze({
            ...extra,
            action,
            reason,
            contractId
        });
    }

    const state = await repository.withTransaction(
        conn => repository.getSettlementExecutionState(
            conn,
            contractId
        )
    );

    if (
        !state ||
        state.contractId !== contractId ||
        typeof state.action !== "string"
    ) {
        throw new Error(
            "executor_invalid_execution_state"
        );
    }

    switch (state.action) {

        case "blocked":
            return result(
                "blocked",
                state.reason,
                {
                    obligationId:
                        state.obligationId ?? null,
                    paymentId:
                        state.paymentId ?? null
                }
            );

        case "wait":
            return result(
                "wait",
                state.reason,
                {
                    obligationId: state.obligationId,
                    paymentId: state.paymentId
                }
            );

        case "authorize": {
            const authorization =
                await repository.withTransaction(
                    conn => repository.authorizeSettlement(
                        conn,
                        contractId
                    )
                );

            if (
                !authorization ||
                authorization.obligationId !==
                    state.obligationId ||
                !authorization.publicationJobId ||
                typeof authorization.alreadyAuthorized
                    !== "boolean"
            ) {
                throw new Error(
                    "executor_invalid_authorization_result"
                );
            }

            return result(
                "progress",
                "settlement_authorized",
                {
                    obligationId:
                        authorization.obligationId,
                    publicationJobId:
                        authorization.publicationJobId,
                    alreadyAuthorized:
                        authorization.alreadyAuthorized
                }
            );
        }

        case "complete":
        case "verify_completion": {
            const completion =
                await repository.withTransaction(
                    conn =>
                        repository.completeSettlementObligation(
                            conn,
                            contractId
                        )
                );

            if (
                !completion ||
                completion.status !== "settled" ||
                completion.contractId !== contractId ||
                completion.obligationId !==
                    state.obligationId ||
                typeof completion.alreadyCompleted
                    !== "boolean"
            ) {
                throw new Error(
                    "executor_invalid_completion_result"
                );
            }

            return result(
                "settled",
                completion.alreadyCompleted
                    ? "settlement_already_completed"
                    : "settlement_completed",
                {
                    obligationId:
                        completion.obligationId,
                    totalPaidWei:
                        completion.totalPaidWei,
                    reviewerPaidWei:
                        completion.reviewerPaidWei,
                    journalPaidWei:
                        completion.journalPaidWei,
                    arPaidWei:
                        completion.arPaidWei,
                    alreadyCompleted:
                        completion.alreadyCompleted
                }
            );
        }


        case "reserve":
        case "recover": {
            if (financial === null) {
                return result(
                    "deferred",
                    "executor_financial_branch_not_installed",
                    {
                        nextAction: state.action,
                        obligationId: state.obligationId,
                        paymentId: state.paymentId
                    }
                );
            }

            const {
                provider,
                signerAddress,
                chainId,
                leaseSeconds = 300,
                enableSigning = false,
                enableBroadcast = false,
                enableReceiptVerification = false,
                enableLedgerCompletion = false,
                enableCompletionRecovery = false,
                enableLeaseRelinquishment = false,
                gasBudgetWei,
                signer,
                expectedBytecodeHash,
                gasPolicy
            } = financial;

            if (
                typeof enableLeaseRelinquishment !== "boolean"
            ) {
                throw new Error(
                    "executor_invalid_lease_relinquishment_configuration"
                );
            }

            if (
                enableLeaseRelinquishment &&
                typeof repository.relinquishSignerLease !==
                    "function"
            ) {
                throw new Error(
                    "executor_missing_lease_relinquishment"
                );
            }

            if (typeof enableSigning !== "boolean") {
                throw new Error(
                    "executor_invalid_signing_configuration"
                );
            }

            if (
                typeof enableBroadcast !== "boolean" ||
                (enableBroadcast && !enableSigning)
            ) {
                throw new Error(
                    "executor_invalid_broadcast_configuration"
                );
            }

            if (
                typeof enableCompletionRecovery !== "boolean" ||
                (
                    enableCompletionRecovery &&
                    !enableLedgerCompletion
                )
            ) {
                throw new Error(
                    "executor_invalid_completion_recovery_configuration"
                );
            }

            if (
                enableCompletionRecovery &&
                typeof repository.reconcilePaymentCompletion !==
                    "function"
            ) {
                throw new Error(
                    "executor_missing_completion_recovery"
                );
            }

            if (
                typeof enableLedgerCompletion !== "boolean" ||
                (
                    enableLedgerCompletion &&
                    !enableReceiptVerification
                )
            ) {
                throw new Error(
                    "executor_invalid_ledger_configuration"
                );
            }

            if (
                enableLedgerCompletion &&
                typeof repository.completeFinalizedPayment !==
                    "function"
            ) {
                throw new Error(
                    "executor_missing_payment_completion"
                );
            }

            if (
                typeof enableReceiptVerification !== "boolean" ||
                (enableReceiptVerification && !enableBroadcast)
            ) {
                throw new Error(
                    "executor_invalid_receipt_configuration"
                );
            }

            if (enableBroadcast) {
                if (
                    typeof gasBudgetWei !== "string" ||
                    !/^[1-9][0-9]*$/.test(gasBudgetWei)
                ) {
                    throw new Error(
                        "executor_invalid_broadcast_gas_budget"
                    );
                }

                if (
                    typeof repository.recordBroadcastAcknowledgement
                        !== "function"
                ) {
                    throw new Error(
                        "executor_broadcast_repository_missing"
                    );
                }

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
                    if (
                        typeof provider?.[method]
                            !== "function"
                    ) {
                        throw new Error(
                            "executor_broadcast_provider_missing:" +
                            method
                        );
                    }
                }
            }

            if (enableSigning) {
                for (const method of [
                    "getPersistedTransaction",
                    "getObligationByContract",
                    "requireOwnedSigner",
                    "persistSignedTransaction",
                    "renewSignerLease"
                ]) {
                    if (
                        typeof repository[method]
                            !== "function"
                    ) {
                        throw new Error(
                            "executor_signing_method_missing:" +
                            method
                        );
                    }
                }

                if (
                    typeof expectedBytecodeHash !== "string" ||
                    !/^0x[a-fA-F0-9]{64}$/.test(
                        expectedBytecodeHash
                    ) ||
                    !gasPolicy ||
                    typeof gasPolicy !== "object"
                ) {
                    throw new Error(
                        "executor_invalid_signing_configuration"
                    );
                }

                if (
                    state.action === "reserve" ||
                    state.attemptId == null
                ) {
                    if (
                        typeof signer?.getAddress
                            !== "function" ||
                        typeof signer?.signTransaction
                            !== "function"
                    ) {
                        throw new Error(
                            "executor_signing_wallet_missing"
                        );
                    }

                    const configuredSigner = getAddress(
                        signerAddress
                    ).toLowerCase();

                    const actualSigner = getAddress(
                        await signer.getAddress()
                    ).toLowerCase();

                    if (actualSigner !== configuredSigner) {
                        throw new Error(
                            "executor_signing_wallet_mismatch"
                        );
                    }
                }
            }

            if (
                typeof repository.reserveExecutionPayment
                    !== "function"
            ) {
                throw new Error(
                    "executor_guarded_reservation_missing"
                );
            }

            if (
                typeof chainId !== "string" ||
                !/^[1-9][0-9]*$/.test(chainId) ||
                chainId !== state.chainId
            ) {
                throw new Error(
                    "executor_chain_mismatch"
                );
            }

            if (
                !Number.isInteger(leaseSeconds) ||
                leaseSeconds < 30 ||
                leaseSeconds > 3600
            ) {
                throw new Error(
                    "executor_invalid_lease_duration"
                );
            }

            const address =
                getAddress(signerAddress).toLowerCase();

            if (
                typeof provider?.getNetwork !== "function" ||
                typeof provider?.getTransactionCount
                    !== "function"
            ) {
                throw new Error(
                    "executor_invalid_provider"
                );
            }

            const network = await provider.getNetwork();

            if (
                typeof network?.chainId !== "bigint" ||
                network.chainId.toString() !== chainId
            ) {
                throw new Error(
                    "executor_network_chain_mismatch"
                );
            }

            let nonce;

            if (state.action === "recover") {
                if (
                    state.signerAddress !== address ||
                    typeof state.nonce !== "string" ||
                    !/^(0|[1-9][0-9]*)$/.test(state.nonce)
                ) {
                    throw new Error(
                        "executor_recovery_identity_mismatch"
                    );
                }

                nonce = state.nonce;

            } else {
                const latest =
                    await provider.getTransactionCount(
                        address,
                        "latest"
                    );

                const pending =
                    await provider.getTransactionCount(
                        address,
                        "pending"
                    );

                if (
                    !Number.isSafeInteger(latest) ||
                    !Number.isSafeInteger(pending) ||
                    latest < 0 ||
                    pending < 0
                ) {
                    throw new Error(
                        "executor_invalid_network_nonce"
                    );
                }

                if (latest !== pending) {
                    return result(
                        "wait",
                        "executor_signer_nonce_unresolved",
                        {
                            obligationId: state.obligationId,
                            paymentId: state.paymentId
                        }
                    );
                }

                nonce = String(latest);
            }

            const reserved =
                await repository.withTransaction(
                    conn =>
                        repository.reserveExecutionPayment(
                            conn,
                            {
                                contractId,
                                obligationId:
                                    state.obligationId,
                                paymentId: state.paymentId,
                                chainId,
                                signerAddress: address,
                                nonce,
                                leaseSeconds,
                                expectedAction: state.action
                            }
                        )
                );

            if (reserved?.action === "retry") {
                if (
                    reserved.contractId !== contractId ||
                    reserved.paymentId !== state.paymentId ||
                    reserved.reason !==
                        "execution_state_changed"
                ) {
                    throw new Error(
                        "executor_invalid_retry_result"
                    );
                }

                return result(
                    "retry",
                    reserved.reason,
                    {
                        obligationId: state.obligationId,
                        paymentId: state.paymentId
                    }
                );
            }

            const reservation = reserved?.reservation;

            if (
                reserved?.action !== "reserved" ||
                !reservation ||
                reservation.contractId !== contractId ||
                reservation.obligationId !==
                    state.obligationId ||
                reservation.paymentId !== state.paymentId ||
                reservation.chainId !== chainId ||
                reservation.signerAddress !== address ||
                reservation.nonce !== nonce ||
                reservation.recoveryRequired !==
                    (state.action === "recover") ||
                typeof reservation.token !== "string" ||
                !/^[a-f0-9-]{36}$/.test(reservation.token)
            ) {
                throw new Error(
                    "executor_invalid_reservation_result"
                );
            }

            async function relinquishAndReturn(outcome) {
                if (!enableLeaseRelinquishment) {
                    return outcome;
                }

                await repository.withTransaction(
                    async conn => {
                        const released =
                            await repository.relinquishSignerLease(
                                conn,
                                reservation
                            );

                        if (
                            !released ||
                            released.action !== "relinquished" ||
                            released.reason !==
                                "signer_worker_lease_relinquished" ||
                            released.contractId !==
                                reservation.contractId ||
                            released.obligationId !==
                                reservation.obligationId ||
                            released.paymentId !==
                                reservation.paymentId ||
                            released.chainId !==
                                reservation.chainId ||
                            released.signerAddress !==
                                reservation.signerAddress ||
                            released.nonce !== reservation.nonce ||
                            released.reservationPreserved !== true
                        ) {
                            throw new Error(
                                "executor_lease_relinquishment_mismatch"
                            );
                        }
                    }
                );

                return Object.freeze({
                    ...outcome,
                    workerLeaseRelinquished: true,
                    reservationPreserved: true
                });
            }

            if (enableSigning) {
                const prepared =
                    await prepareDurableTransaction({
                        repository,
                        provider,
                        signer,
                        reservation,
                        expectedBytecodeHash,
                        gasPolicy
                    });

                if (
                    prepared?.action !== "prepared" ||
                    prepared.contractId !== contractId ||
                    prepared.obligationId !==
                        reservation.obligationId ||
                    prepared.paymentId !==
                        reservation.paymentId ||
                    typeof prepared.attemptId !== "string" ||
                    !/^[1-9][0-9]*$/.test(
                        prepared.attemptId
                    ) ||
                    typeof prepared.txHash !== "string" ||
                    !/^0x[a-fA-F0-9]{64}$/.test(
                        prepared.txHash
                    ) ||
                    !["signed", "broadcast", "confirmed"]
                        .includes(prepared.status) ||
                    typeof prepared.recovered !== "boolean"
                ) {
                    throw new Error(
                        "executor_invalid_preparation_result"
                    );
                }

                if (enableBroadcast) {
                    // Refresh ownership before entering
                    // the independent broadcast executor.

                    await repository.withTransaction(
                        conn =>
                            repository.renewSignerLease(
                                conn,
                                reservation,
                                leaseSeconds
                            )
                    );

                    const outcome =
                        await broadcastPersistedTransaction({
                            repository,
                            provider,
                            reservation,
                            expectedBytecodeHash,
                            gasBudgetWei
                        });

                    if (
                        !outcome ||
                        typeof outcome.action !== "string" ||
                        typeof outcome.reason !== "string"
                    ) {
                        throw new Error(
                            "executor_invalid_broadcast_result"
                        );
                    }

                    if (
                        outcome.txHash != null &&
                        outcome.txHash !== prepared.txHash
                    ) {
                        throw new Error(
                            "executor_broadcast_hash_mismatch"
                        );
                    }

                    if (
                        outcome.paymentId != null &&
                        outcome.paymentId !==
                            reservation.paymentId
                    ) {
                        throw new Error(
                            "executor_broadcast_payment_mismatch"
                        );
                    }

                    if (
                        outcome.attemptId != null &&
                        outcome.attemptId !==
                            prepared.attemptId
                    ) {
                        throw new Error(
                            "executor_broadcast_attempt_mismatch"
                        );
                    }

                    const context = {
                        obligationId:
                            reservation.obligationId,
                        paymentId: reservation.paymentId,
                        attemptId: prepared.attemptId,
                        chainId: reservation.chainId,
                        nonce: reservation.nonce,
                        txHash: prepared.txHash
                    };

                    switch (outcome.action) {
                        case "broadcast":
                            if (
                                outcome.txHash !==
                                    prepared.txHash ||
                                outcome.paymentId !==
                                    reservation.paymentId ||
                                outcome.attemptId !==
                                    prepared.attemptId ||
                                outcome.acknowledgementRecorded
                                    !== true
                            ) {
                                throw new Error(
                                    "executor_broadcast_acknowledgement_invalid"
                                );
                            }

                            return relinquishAndReturn(result(
                                "progress",
                                "executor_transaction_broadcast",
                                context
                            ));

                        case "verify_receipt": {
                            if (!enableReceiptVerification) {
                                return relinquishAndReturn(result(
                                    "progress",
                                    "executor_receipt_verification_required",
                                    context
                                ));
                            }

                            // Obtain committed transaction
                            // and payment records under
                            // repository ownership checks.

                            const records =
                                await repository.withTransaction(
                                    async conn => {
                                        const persisted =
                                            await repository.getPersistedTransaction(
                                                conn,
                                                reservation
                                            );

                                        if (
                                            !persisted ||
                                            persisted.attemptId !==
                                                prepared.attemptId ||
                                            persisted.paymentId !==
                                                reservation.paymentId ||
                                            persisted.txHash !==
                                                prepared.txHash
                                        ) {
                                            throw new Error(
                                                "executor_receipt_transaction_mismatch"
                                            );
                                        }

                                        const data =
                                            await repository.getObligationByContract(
                                                conn,
                                                contractId
                                            );

                                        const obligation =
                                            data?.obligation;

                                        if (
                                            !obligation ||
                                            obligation.id !==
                                                reservation.obligationId ||
                                            obligation.contract_id !==
                                                contractId ||
                                            obligation.status !==
                                                "settling" ||
                                            !Array.isArray(
                                                data.payments
                                            )
                                        ) {
                                            throw new Error(
                                                "executor_receipt_obligation_mismatch"
                                            );
                                        }

                                        const payment =
                                            data.payments.find(
                                                row =>
                                                    row.id ===
                                                    reservation.paymentId
                                            );

                                        if (
                                            !payment ||
                                            payment.obligation_id !==
                                                obligation.id ||
                                            payment.status !==
                                                "executing"
                                        ) {
                                            throw new Error(
                                                "executor_receipt_payment_mismatch"
                                            );
                                        }

                                        await repository.requireOwnedSigner(
                                            conn,
                                            reservation
                                        );

                                        return {
                                            persisted,
                                            obligation,
                                            payment
                                        };
                                    }
                                );

                            // Blockchain verification occurs
                            // outside the database transaction.

                            const evidence =
                                await verifySettlementReceipt({
                                    provider,
                                    reservation,
                                    persisted: records.persisted,
                                    obligation: records.obligation,
                                    payment: records.payment
                                });

                            if (
                                !evidence ||
                                typeof evidence.action !==
                                    "string" ||
                                typeof evidence.reason !==
                                    "string"
                            ) {
                                throw new Error(
                                    "executor_invalid_receipt_result"
                                );
                            }

                            if (
                                evidence.txHash != null &&
                                evidence.txHash !==
                                    prepared.txHash
                            ) {
                                throw new Error(
                                    "executor_receipt_hash_mismatch"
                                );
                            }

                            switch (evidence.action) {
                                case "wait":
                                    return relinquishAndReturn(result(
                                        "wait",
                                        evidence.reason,
                                        context
                                    ));

                                case "blocked":
                                    return result(
                                        "blocked",
                                        evidence.reason,
                                        context
                                    );

                                case "finalized":
                                    if (
                                        evidence.reason !==
                                            "settlement_receipt_verified" ||
                                        evidence.receiptStatus !== 1 ||
                                        evidence.txHash !==
                                            prepared.txHash ||
                                        evidence.paymentId !==
                                            reservation.paymentId ||
                                        evidence.obligationId !==
                                            reservation.obligationId ||
                                        evidence.chainId !==
                                            reservation.chainId ||
                                        evidence.nonce !==
                                            reservation.nonce ||
                                        evidence.signerAddress !==
                                            reservation.signerAddress ||
                                        evidence.amountWei !==
                                            records.payment.amount_wei ||
                                        evidence.paymentReason !==
                                            records.payment.payment_reason
                                    ) {
                                        throw new Error(
                                            "executor_finalized_evidence_mismatch"
                                        );
                                    }

                                    if (enableLedgerCompletion) {
                                        // The repository independently
                                        // checks durable transaction
                                        // identity and worker ownership.
                                        //
                                        // Ledger insertion, payment
                                        // completion, attempt finalization
                                        // and signer release must commit
                                        // together.

                                        let completed;
                                        let completionRecovered = false;

                                        try {
                                            completed =
                                                await repository.withTransaction(
                                                    async conn =>
                                                        repository.completeFinalizedPayment(
                                                            conn,
                                                            reservation,
                                                            evidence
                                                        )
                                                );
                                        } catch (error) {
                                            if (
                                                !enableCompletionRecovery ||
                                                error?.code !==
                                                    "SETTLEMENT_COMMIT_OUTCOME_UNKNOWN"
                                            ) {
                                                throw error;
                                            }

                                            // Use a new database transaction.
                                            // Never repeat the payment or
                                            // ledger insertion blindly.

                                            const recovered =
                                                await repository.withTransaction(
                                                    async conn =>
                                                        repository.reconcilePaymentCompletion(
                                                            conn,
                                                            reservation,
                                                            evidence
                                                        )
                                                );

                                            if (
                                                !recovered ||
                                                typeof recovered.action !==
                                                    "string" ||
                                                typeof recovered.reason !==
                                                    "string" ||
                                                recovered.contractId !==
                                                    contractId ||
                                                recovered.paymentId !==
                                                    reservation.paymentId
                                            ) {
                                                throw new Error(
                                                    "executor_completion_recovery_mismatch"
                                                );
                                            }

                                            if (
                                                recovered.action === "blocked"
                                            ) {
                                                return result(
                                                    "blocked",
                                                    recovered.reason,
                                                    context
                                                );
                                            }

                                            if (
                                                recovered.obligationId !==
                                                    reservation.obligationId ||
                                                recovered.attemptId !==
                                                    prepared.attemptId ||
                                                recovered.txHash !==
                                                    evidence.txHash
                                            ) {
                                                throw new Error(
                                                    "executor_completion_recovery_mismatch"
                                                );
                                            }

                                            switch (recovered.action) {
                                                case "completed":
                                                    if (
                                                        recovered.reason !==
                                                            "payment_completion_already_committed"
                                                    ) {
                                                        throw new Error(
                                                            "executor_completion_recovery_mismatch"
                                                        );
                                                    }

                                                    completed = {
                                                        status: "paid",
                                                        contractId,
                                                        obligationId:
                                                            recovered.obligationId,
                                                        paymentId:
                                                            recovered.paymentId,
                                                        attemptId:
                                                            recovered.attemptId,
                                                        ledgerTransactionId:
                                                            recovered.ledgerTransactionId,
                                                        txHash:
                                                            recovered.txHash,
                                                        amountWei:
                                                            evidence.amountWei,
                                                        gasCostWei:
                                                            evidence.gasCostWei,
                                                        signerReleased: true
                                                    };

                                                    completionRecovered = true;
                                                    break;

                                                case "incomplete":
                                                    if (
                                                        recovered.reason !==
                                                            "payment_completion_not_committed" ||
                                                        recovered.requiresFreshReceiptVerification !==
                                                            true ||
                                                        recovered.requiresSignerLease !==
                                                            true
                                                    ) {
                                                        throw new Error(
                                                            "executor_completion_recovery_mismatch"
                                                        );
                                                    }

                                                    // Do not retry completion
                                                    // within this invocation.
                                                    // A later invocation must
                                                    // reacquire ownership and
                                                    // verify the receipt again.

                                                    return result(
                                                        "retry",
                                                        "executor_payment_completion_not_committed",
                                                        {
                                                            ...context,
                                                            requiresFreshReceiptVerification:
                                                                true,
                                                            requiresSignerLease:
                                                                true
                                                        }
                                                    );

                                                default:
                                                    throw new Error(
                                                        "executor_unknown_completion_recovery_action"
                                                    );
                                            }
                                        }

                                        if (
                                            !completed ||
                                            completed.status !== "paid" ||
                                            completed.contractId !==
                                                contractId ||
                                            completed.obligationId !==
                                                reservation.obligationId ||
                                            completed.paymentId !==
                                                reservation.paymentId ||
                                            completed.attemptId !==
                                                prepared.attemptId ||
                                            completed.txHash !==
                                                evidence.txHash ||
                                            completed.amountWei !==
                                                evidence.amountWei ||
                                            completed.gasCostWei !==
                                                evidence.gasCostWei ||
                                            completed.signerReleased !==
                                                true ||
                                            typeof completed.ledgerTransactionId !==
                                                "string" ||
                                            !/^[1-9][0-9]*$/.test(
                                                completed.ledgerTransactionId
                                            )
                                        ) {
                                            throw new Error(
                                                "executor_payment_completion_mismatch"
                                            );
                                        }

                                        return result(
                                            "progress",
                                            completionRecovered
                                                ? "executor_payment_completion_recovered"
                                                : "executor_payment_completed",
                                            {
                                                ...context,
                                                ledgerTransactionId:
                                                    completed.ledgerTransactionId,
                                                amountWei:
                                                    completed.amountWei,
                                                gasCostWei:
                                                    completed.gasCostWei,
                                                blockNumber:
                                                    evidence.blockNumber,
                                                blockHash:
                                                    evidence.blockHash,
                                                finalizedBlockNumber:
                                                    evidence.finalizedBlockNumber,
                                                finalizedBlockHash:
                                                    evidence.finalizedBlockHash,
                                                signerReleased: true
                                            }
                                        );
                                    }

                                    // Verification-only mode does
                                    // not modify financial records.

                                    return relinquishAndReturn(result(
                                        "progress",
                                        "executor_receipt_finalized",
                                        {
                                            ...context,
                                            blockNumber:
                                                evidence.blockNumber,
                                            blockHash:
                                                evidence.blockHash,
                                            finalizedBlockNumber:
                                                evidence.finalizedBlockNumber,
                                            finalizedBlockHash:
                                                evidence.finalizedBlockHash,
                                            amountWei:
                                                evidence.amountWei,
                                            gasCostWei:
                                                evidence.gasCostWei
                                        }
                                    ));

                                default:
                                    throw new Error(
                                        "executor_unknown_receipt_action"
                                    );
                            }
                        }

                        case "wait":
                            return relinquishAndReturn(result(
                                "wait",
                                outcome.reason,
                                context
                            ));

                        case "blocked":
                            return result(
                                "blocked",
                                outcome.reason,
                                context
                            );

                        case "reconcile":
                            // Submission or acknowledgement
                            // outcome is uncertain.
                            // Preserve the original transaction.
                            return result(
                                "retry",
                                outcome.reason,
                                context
                            );

                        case "broadcast_candidate":
                            // Reconciliation may return this
                            // after an uncertain submission.
                            // Never broadcast again here.
                            return result(
                                "retry",
                                "executor_broadcast_reconciliation_required",
                                context
                            );

                        default:
                            throw new Error(
                                "executor_unknown_broadcast_action"
                            );
                    }
                }

                // Signing-only compatibility mode.

                return relinquishAndReturn(result(
                    "progress",
                    prepared.recovered
                        ? "executor_signed_transaction_recovered"
                        : "executor_signed_transaction_persisted",
                    {
                        obligationId:
                            reservation.obligationId,
                        paymentId: reservation.paymentId,
                        attemptId: prepared.attemptId,
                        chainId: reservation.chainId,
                        nonce: reservation.nonce,
                        txHash: prepared.txHash,
                        transactionStatus: prepared.status,
                        recovered: prepared.recovered
                    }
                ));
            }

            // Reservation-only compatibility mode.
            // Never expose the private lease token.

            return relinquishAndReturn(result(
                "progress",
                reservation.recoveryRequired
                    ? "executor_reservation_recovered"
                    : "executor_payment_reserved",
                {
                    obligationId: reservation.obligationId,
                    paymentId: reservation.paymentId,
                    chainId: reservation.chainId,
                    nonce: reservation.nonce,
                    recoveryRequired:
                        reservation.recoveryRequired
                }
            ));
        }

        default:
            throw new Error(
                "executor_unknown_execution_action"
            );
    }
}
