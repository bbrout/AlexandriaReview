/**
 * Durable settlement transaction preparation and signing.
 *
 * Existing signed transactions are recovered, never replaced.
 * Blockchain operations occur outside database transactions.
 *
 * This module does not broadcast transactions.
 */

import { getAddress } from "ethers";

import {
    verifyBlockchainEnvironment,
    preparePaymentTransaction
} from "./blockchain.js";

import {
    validateSignedTransaction
} from "./transactions.js";

export async function prepareDurableTransaction({
    repository,
    provider,
    signer,
    reservation,
    expectedBytecodeHash,
    gasPolicy
}) {
    for (const method of [
        "withTransaction",
        "getPersistedTransaction",
        "getObligationByContract",
        "requireOwnedSigner",
        "persistSignedTransaction",
        "renewSignerLease"
    ]) {
        if (typeof repository?.[method] !== "function") {
            throw new Error(
                "signing_repository_method_missing:" +
                method
            );
        }
    }

    if (
        !reservation ||
        typeof reservation.contractId !== "string" ||
        typeof reservation.obligationId !== "string" ||
        typeof reservation.paymentId !== "string" ||
        typeof reservation.chainId !== "string" ||
        typeof reservation.nonce !== "string" ||
        typeof reservation.token !== "string"
    ) {
        throw new Error("signing_invalid_reservation");
    }

    async function loadPersisted() {
        return repository.withTransaction(
            conn =>
                repository.getPersistedTransaction(
                    conn,
                    reservation
                )
        );
    }

    function validatePersisted(persisted) {
        if (
            !persisted ||
            persisted.paymentId !== reservation.paymentId ||
            persisted.chainId !== reservation.chainId ||
            persisted.signerAddress !==
                reservation.signerAddress ||
            persisted.nonce !== reservation.nonce ||
            !["signed", "broadcast", "confirmed"].includes(
                persisted.status
            ) ||
            typeof persisted.txHash !== "string" ||
            !/^0x[a-fA-F0-9]{64}$/.test(
                persisted.txHash
            ) ||
            typeof persisted.signedTransaction !== "string"
        ) {
            throw new Error(
                "signing_persisted_identity_mismatch"
            );
        }
    }

    function result(persisted, recovered) {
        return Object.freeze({
            action: "prepared",
            reason: recovered
                ? "existing_signed_transaction_recovered"
                : "signed_transaction_durably_persisted",
            contractId: reservation.contractId,
            obligationId: reservation.obligationId,
            paymentId: reservation.paymentId,
            attemptId: persisted.attemptId,
            txHash: persisted.txHash,
            status: persisted.status,
            recovered
        });
    }

    // Recover committed bytes before attempting any signing.
    const existing = await loadPersisted();

    if (existing !== null) {
        validatePersisted(existing);

        return result(existing, true);
    }

    if (
        typeof signer?.getAddress !== "function" ||
        typeof signer?.signTransaction !== "function"
    ) {
        throw new Error("signing_invalid_signer");
    }

    const address = getAddress(
        await signer.getAddress()
    ).toLowerCase();

    if (address !== reservation.signerAddress) {
        throw new Error("signing_signer_mismatch");
    }

    // Obtain the financial records and confirm ownership.
    // Commit before any blockchain communication.

    const records = await repository.withTransaction(
        async conn => {
            const data =
                await repository.getObligationByContract(
                    conn,
                    reservation.contractId
                );

            const obligation = data?.obligation;

            if (!Array.isArray(data?.payments)) {
                throw new Error(
                    "signing_obligation_mismatch"
                );
            }

            if (
                !obligation ||
                obligation.id !== reservation.obligationId ||
                obligation.contract_id !==
                    reservation.contractId ||
                obligation.chain_id !== reservation.chainId ||
                obligation.status !== "settling"
            ) {
                throw new Error(
                    "signing_obligation_mismatch"
                );
            }

            const payment = data.payments.find(
                p => p.id === reservation.paymentId
            );

            if (
                !payment ||
                payment.obligation_id !== obligation.id ||
                payment.status !== "executing"
            ) {
                throw new Error(
                    "signing_payment_mismatch"
                );
            }

            await repository.requireOwnedSigner(
                conn,
                reservation
            );

            return { obligation, payment };
        }
    );

    const { obligation, payment } = records;

    const environment =
        await verifyBlockchainEnvironment({
            provider,
            chainId: reservation.chainId,
            escrowAddress: obligation.escrow_address,
            signerAddress: reservation.signerAddress,
            expectedBytecodeHash
        });

    const prepared =
        await preparePaymentTransaction({
            provider,
            environment,
            obligation,
            payment,
            reservation,
            gasPolicy
        });

    // Renew the lease and check again for committed bytes
    // before performing local signing.

    const beforeSigning =
        await repository.withTransaction(
            async conn => {
                const persisted =
                    await repository.getPersistedTransaction(
                        conn,
                        reservation
                    );

                if (persisted !== null) {
                    return persisted;
                }

                await repository.renewSignerLease(
                    conn,
                    reservation
                );

                return null;
            }
        );

    if (beforeSigning !== null) {
        validatePersisted(beforeSigning);

        return result(beforeSigning, true);
    }

    // Sign locally. Never call sendTransaction().
    const signedTransaction =
        await signer.signTransaction(
            prepared.transaction
        );

    const validated = validateSignedTransaction({
        signedTransaction,
        reservation,
        obligation,
        payment
    });

    if (
        validated.gasLimit !==
            prepared.transaction.gasLimit.toString() ||
        validated.maxFeePerGasWei !==
            prepared.transaction.maxFeePerGas.toString() ||
        validated.maxPriorityFeePerGasWei !==
            prepared.transaction.maxPriorityFeePerGas
                .toString() ||
        validated.maximumGasCostWei !==
            prepared.maximumGasCostWei
    ) {
        throw new Error(
            "signing_prepared_gas_mismatch"
        );
    }

    // Persist in a separate transaction.
    // Any commit uncertainty propagates to the caller.

    const stored = await repository.withTransaction(
        conn =>
            repository.persistSignedTransaction(
                conn,
                reservation,
                signedTransaction
            )
    );

    if (
        !stored ||
        stored.paymentId !== reservation.paymentId ||
        stored.txHash !== validated.txHash ||
        typeof stored.alreadyPersisted !== "boolean"
    ) {
        throw new Error(
            "signing_persistence_result_mismatch"
        );
    }

    // Independent committed retrieval.
    // Never rely solely on the persistence acknowledgement.

    const committed = await loadPersisted();

    validatePersisted(committed);

    if (
        committed.attemptId !== stored.attemptId ||
        committed.txHash !== validated.txHash ||
        committed.signedTransaction !== signedTransaction ||
        committed.gasLimit !== validated.gasLimit ||
        committed.maxFeePerGasWei !==
            validated.maxFeePerGasWei ||
        committed.maxPriorityFeePerGasWei !==
            validated.maxPriorityFeePerGasWei ||
        committed.maximumGasCostWei !==
            validated.maximumGasCostWei
    ) {
        throw new Error(
            "signing_committed_transaction_mismatch"
        );
    }

    return result(
        committed,
        stored.alreadyPersisted
    );
}
