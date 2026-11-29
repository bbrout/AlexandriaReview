import {
    Transaction,
    Interface,
    getAddress,
    keccak256
} from "ethers";

const escrowInterface = new Interface([
    "function releaseFromAuthor(address author, address recipient, uint256 amount, string reason)"
]);

function normalizeAddress(value) {
    return getAddress(value).toLowerCase();
}

function requireMatch(actual, expected, name) {
    if (actual !== expected) {
        throw new Error("transaction_" + name + "_mismatch");
    }
}

export function validateSignedTransaction({
    signedTransaction,
    reservation,
    obligation,
    payment
}) {
    if (
        typeof signedTransaction !== "string" ||
        !/^0x(?:[a-fA-F0-9]{2})+$/.test(signedTransaction) ||
        signedTransaction.length > 32768
    ) {
        throw new Error("invalid_signed_transaction");
    }

    const tx = Transaction.from(signedTransaction);

    if (!tx.isSigned() || !tx.from || !tx.hash) {
        throw new Error("transaction_not_signed");
    }

    requireMatch(tx.type, 2, "type");

    requireMatch(
        tx.chainId,
        BigInt(reservation.chainId),
        "chain"
    );

    requireMatch(
        tx.chainId,
        BigInt(obligation.chain_id),
        "obligation_chain"
    );

    requireMatch(
        payment.id,
        reservation.paymentId,
        "payment_id"
    );

    requireMatch(
        payment.obligation_id,
        obligation.id,
        "obligation_id"
    );

    requireMatch(
        obligation.contract_id,
        reservation.contractId,
        "contract_id"
    );

    requireMatch(
        obligation.id,
        reservation.obligationId,
        "reservation_obligation"
    );

    requireMatch(
        normalizeAddress(tx.from),
        normalizeAddress(reservation.signerAddress),
        "signer"
    );

    requireMatch(
        BigInt(tx.nonce),
        BigInt(reservation.nonce),
        "nonce"
    );

    if (!tx.to) {
        throw new Error("transaction_destination_missing");
    }

    requireMatch(
        normalizeAddress(tx.to),
        normalizeAddress(obligation.escrow_address),
        "destination"
    );

    requireMatch(tx.value, 0n, "value");

    const amountWei = BigInt(payment.amount_wei);

    if (amountWei <= 0n) {
        throw new Error("invalid_payment_amount");
    }

    if (
        obligation.status !== "settling" ||
        payment.status !== "executing"
    ) {
        throw new Error("payment_not_executable");
    }

    const expectedData =
        escrowInterface.encodeFunctionData(
            "releaseFromAuthor",
            [
                obligation.author_wallet,
                payment.recipient_wallet,
                amountWei,
                payment.payment_reason
            ]
        );

    requireMatch(
        tx.data.toLowerCase(),
        expectedData.toLowerCase(),
        "calldata"
    );

    if (
        tx.gasLimit <= 0n ||
        tx.maxFeePerGas === null ||
        tx.maxPriorityFeePerGas === null ||
        tx.maxFeePerGas <= 0n ||
        tx.maxPriorityFeePerGas < 0n ||
        tx.maxPriorityFeePerGas > tx.maxFeePerGas
    ) {
        throw new Error("invalid_transaction_gas");
    }

    const hash = keccak256(signedTransaction);

    requireMatch(
        tx.hash.toLowerCase(),
        hash.toLowerCase(),
        "hash"
    );

    return Object.freeze({
        txHash: hash.toLowerCase(),
        signedTransaction,
        chainId: tx.chainId.toString(),
        signerAddress: normalizeAddress(tx.from),
        nonce: tx.nonce.toString(),
        gasLimit: tx.gasLimit.toString(),
        maxFeePerGasWei: tx.maxFeePerGas.toString(),
        maxPriorityFeePerGasWei:
            tx.maxPriorityFeePerGas.toString(),
        maximumGasCostWei:
            (tx.gasLimit * tx.maxFeePerGas).toString()
    });
}
