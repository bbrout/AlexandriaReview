import {
    reconcilePersistedTransaction,
    verifyBlockchainEnvironment,
    verifyPaymentFunding
} from "./blockchain.js";

export async function broadcastPersistedTransaction({
    repository,
    provider,
    reservation,
    expectedBytecodeHash,
    gasBudgetWei
}) {
    function result(action, reason, extra = {}) {
        return Object.freeze({
            action,
            reason,
            ...extra
        });
    }

    function sameHash(a, b) {
        return (
            typeof a === "string" &&
            typeof b === "string" &&
            /^0x[a-fA-F0-9]{64}$/.test(a) &&
            /^0x[a-fA-F0-9]{64}$/.test(b) &&
            a.toLowerCase() === b.toLowerCase()
        );
    }

    async function loadPersisted() {
        return repository.withTransaction(
            async conn => {
                await repository.requireOwnedSigner(
                    conn,
                    reservation
                );

                return repository.getPersistedTransaction(
                    conn,
                    reservation
                );
            }
        );
    }

    const persisted = await loadPersisted();

    if (!persisted) {
        return result(
            "blocked",
            "persisted_transaction_missing"
        );
    }

    const evidence = {
        attemptId: persisted.attemptId,
        paymentId: persisted.paymentId,
        txHash: persisted.txHash
    };

    const reconciliation =
        await reconcilePersistedTransaction({
            provider,
            persisted
        });

    if (
        reconciliation.action !==
        "broadcast_candidate"
    ) {
        return result(
            reconciliation.action,
            reconciliation.reason,
            {
                ...evidence,
                reconciliation
            }
        );
    }

    const current = await loadPersisted();

    if (
        !current ||
        current.attemptId !== persisted.attemptId ||
        current.paymentId !== persisted.paymentId ||
        !sameHash(current.txHash, persisted.txHash) ||
        current.signedTransaction !==
            persisted.signedTransaction ||
        current.chainId !== persisted.chainId ||
        current.signerAddress !==
            persisted.signerAddress ||
        current.nonce !== persisted.nonce ||
        current.status !== persisted.status ||
        current.broadcastCandidate !== true
    ) {
        return result(
            "blocked",
            "persisted_transaction_changed",
            evidence
        );
    }

    const settlement =
        await repository.withTransaction(
            async conn => {
                const data =
                    await repository.getObligationByContract(
                        conn,
                        reservation.contractId
                    );

                if (!data) {
                    throw new Error(
                        "settlement_obligation_not_found"
                    );
                }

                const payment = data.payments.find(
                    row => row.id === current.paymentId
                );

                if (!payment) {
                    throw new Error("payment_not_found");
                }

                await repository.requireOwnedSigner(
                    conn,
                    reservation
                );

                return {
                    obligation: data.obligation,
                    payment
                };
            }
        );

    const environment =
        await verifyBlockchainEnvironment({
            provider,
            chainId: current.chainId,
            escrowAddress:
                settlement.obligation.escrow_address,
            signerAddress: current.signerAddress,
            expectedBytecodeHash
        });

    await verifyPaymentFunding({
        provider,
        environment,
        obligation: settlement.obligation,
        payment: settlement.payment,
        maximumGasCostWei:
            current.maximumGasCostWei,
        gasBudgetWei
    });

    const finalReconciliation =
        await reconcilePersistedTransaction({
            provider,
            persisted: current
        });

    if (
        finalReconciliation.action !==
        "broadcast_candidate"
    ) {
        return result(
            finalReconciliation.action,
            finalReconciliation.reason,
            evidence
        );
    }

    const authorized = await loadPersisted();

    if (
        !authorized ||
        authorized.attemptId !== current.attemptId ||
        authorized.paymentId !== current.paymentId ||
        !sameHash(authorized.txHash, current.txHash) ||
        authorized.signedTransaction !==
            current.signedTransaction ||
        authorized.chainId !== current.chainId ||
        authorized.signerAddress !==
            current.signerAddress ||
        authorized.nonce !== current.nonce ||
        authorized.status !== current.status ||
        authorized.maximumGasCostWei !==
            current.maximumGasCostWei ||
        authorized.broadcastCandidate !== true
    ) {
        return result(
            "blocked",
            "broadcast_authorization_changed",
            evidence
        );
    }

    let response;

    try {
        response = await provider.broadcastTransaction(
            current.signedTransaction
        );
    } catch {
        return result(
            "reconcile",
            "broadcast_outcome_unknown",
            evidence
        );
    }

    if (
        !response ||
        !sameHash(response.hash, current.txHash)
    ) {
        return result(
            "blocked",
            "broadcast_response_hash_mismatch",
            evidence
        );
    }

    const acknowledgement = result(
        "broadcast",
        "persisted_transaction_submitted",
        evidence
    );

    let recorded;

    try {
        recorded = await repository.withTransaction(
            async conn =>
                repository.recordBroadcastAcknowledgement(
                    conn,
                    reservation,
                    acknowledgement
                )
        );
    } catch {
        return result(
            "reconcile",
            "broadcast_acknowledgement_outcome_unknown",
            evidence
        );
    }

    return result(
        "broadcast",
        "persisted_transaction_submitted",
        {
            ...evidence,
            acknowledgementRecorded: true,
            alreadyRecorded: recorded.alreadyRecorded
        }
    );
}
