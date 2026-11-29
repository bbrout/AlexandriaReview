import { validateSignedTransaction } from "./transactions.js";
import {
    Contract,
    Interface,
    getAddress,
    keccak256
} from "ethers";

const escrowABI = [
    "function owner() view returns (address)",
    "function paused() view returns (bool)",
    "function balanceOf(address author) view returns (uint256)",
    "function releaseFromAuthor(address author, address recipient, uint256 amount, string reason)"
];

function normalizeAddress(value) {
    return getAddress(value).toLowerCase();
}

function requireUnsignedInteger(value, name) {
    if (
        typeof value !== "string" ||
        !/^(0|[1-9][0-9]*)$/.test(value)
    ) {
        throw new Error("invalid_" + name);
    }

    return BigInt(value);
}

export async function verifyBlockchainEnvironment({
    provider,
    chainId,
    escrowAddress,
    signerAddress,
    expectedBytecodeHash
}) {
    const expectedChain = requireUnsignedInteger(
        chainId, "chain_id"
    );

    if (
        typeof expectedBytecodeHash !== "string" ||
        !/^0x[a-fA-F0-9]{64}$/.test(expectedBytecodeHash)
    ) {
        throw new Error("invalid_expected_bytecode_hash");
    }

    const escrowWallet = normalizeAddress(escrowAddress);
    const signerWallet = normalizeAddress(signerAddress);

    const network = await provider.getNetwork();

    if (network.chainId !== expectedChain) {
        throw new Error("blockchain_chain_mismatch");
    }

    const block = await provider.getBlock("latest");

    if (!block || !block.hash) {
        throw new Error("blockchain_head_unavailable");
    }

    const blockTag = block.number;

    const code = await provider.getCode(
        escrowWallet, blockTag
    );

    if (!code || code === "0x") {
        throw new Error("escrow_contract_not_deployed");
    }

    const bytecodeHash = keccak256(code);

    if (
        bytecodeHash.toLowerCase() !==
        expectedBytecodeHash.toLowerCase()
    ) {
        throw new Error("escrow_bytecode_mismatch");
    }

    const escrow = new Contract(
        escrowWallet,
        escrowABI,
        provider
    );

    const owner = await escrow.owner({ blockTag });

    if (normalizeAddress(owner) !== signerWallet) {
        throw new Error("escrow_signer_not_owner");
    }

    if (await escrow.paused({ blockTag })) {
        throw new Error("escrow_contract_paused");
    }

    const signerBalance = await provider.getBalance(
        signerWallet, blockTag
    );

    const canonicalBlock = await provider.getBlock(
        blockTag
    );

    if (
        !canonicalBlock ||
        canonicalBlock.hash !== block.hash
    ) {
        throw new Error("blockchain_head_changed");
    }

    return Object.freeze({
        chainId: network.chainId.toString(),
        escrowAddress: escrowWallet,
        signerAddress: signerWallet,
        bytecodeHash,
        blockNumber: block.number,
        blockHash: block.hash,
        signerBalanceWei: signerBalance.toString()
    });
}

export async function verifyPaymentFunding({
    provider,
    environment,
    obligation,
    payment,
    maximumGasCostWei,
    gasBudgetWei
}) {
    if (
        obligation.chain_id !== environment.chainId ||
        normalizeAddress(obligation.escrow_address) !==
            environment.escrowAddress
    ) {
        throw new Error("funding_environment_mismatch");
    }

    if (
        obligation.status !== "settling" ||
        payment.status !== "executing" ||
        payment.obligation_id !== obligation.id
    ) {
        throw new Error("payment_not_executable");
    }

    const amount = requireUnsignedInteger(
        payment.amount_wei, "payment_amount"
    );

    const gasCost = requireUnsignedInteger(
        maximumGasCostWei, "maximum_gas_cost"
    );

    const gasBudget = requireUnsignedInteger(
        gasBudgetWei, "gas_budget"
    );

    if (amount === 0n) {
        throw new Error("invalid_payment_amount");
    }

    if (gasCost === 0n || gasBudget === 0n) {
        throw new Error("invalid_gas_budget");
    }

    if (gasCost > gasBudget) {
        throw new Error("transaction_gas_budget_exceeded");
    }

    const escrow = new Contract(
        environment.escrowAddress,
        escrowABI,
        provider
    );

    const blockTag = environment.blockNumber;

    const authorBalance = await escrow.balanceOf(
        obligation.author_wallet,
        { blockTag }
    );

    if (authorBalance < amount) {
        throw new Error("insufficient_author_escrow");
    }

    const signerBalance = await provider.getBalance(
        environment.signerAddress,
        blockTag
    );

    if (signerBalance < gasCost) {
        throw new Error("insufficient_signer_gas_funds");
    }

    const canonicalBlock = await provider.getBlock(
        blockTag
    );

    if (
        !canonicalBlock ||
        canonicalBlock.hash !== environment.blockHash
    ) {
        throw new Error("blockchain_head_changed");
    }

    return Object.freeze({
        paymentId: payment.id,
        amountWei: amount.toString(),
        authorBalanceWei: authorBalance.toString(),
        signerBalanceWei: signerBalance.toString(),
        maximumGasCostWei: gasCost.toString(),
        gasBudgetWei: gasBudget.toString(),
        blockNumber: blockTag,
        blockHash: environment.blockHash
    });
}


export async function preparePaymentTransaction({
    provider,
    environment,
    obligation,
    payment,
    reservation,
    gasPolicy
}) {
    if (
        reservation.chainId !== environment.chainId ||
        reservation.obligationId !== obligation.id ||
        reservation.contractId !== obligation.contract_id ||
        reservation.paymentId !== payment.id ||
        normalizeAddress(reservation.signerAddress) !==
            environment.signerAddress
    ) {
        throw new Error("transaction_reservation_mismatch");
    }

    const nonce = requireUnsignedInteger(
        reservation.nonce, "nonce"
    );

    if (nonce > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error("unsupported_transaction_nonce");
    }

    const maximumGasLimit = requireUnsignedInteger(
        gasPolicy.maximumGasLimit,
        "maximum_gas_limit"
    );

    const maximumFeePerGas = requireUnsignedInteger(
        gasPolicy.maximumFeePerGasWei,
        "maximum_fee_per_gas"
    );

    const maximumPriorityFee = requireUnsignedInteger(
        gasPolicy.maximumPriorityFeePerGasWei,
        "maximum_priority_fee"
    );

    const gasBudget = requireUnsignedInteger(
        gasPolicy.maximumGasCostWei,
        "maximum_gas_cost"
    );

    const bufferBps = gasPolicy.gasBufferBasisPoints;

    if (
        !Number.isInteger(bufferBps) ||
        bufferBps < 0 ||
        bufferBps > 10000 ||
        maximumGasLimit === 0n ||
        maximumFeePerGas === 0n ||
        maximumPriorityFee > maximumFeePerGas ||
        gasBudget === 0n
    ) {
        throw new Error("invalid_gas_policy");
    }

    if (
        obligation.chain_id !== environment.chainId ||
        normalizeAddress(obligation.escrow_address) !==
            environment.escrowAddress ||
        obligation.status !== "settling" ||
        payment.status !== "executing" ||
        payment.obligation_id !== obligation.id
    ) {
        throw new Error("payment_not_executable");
    }

    const amount = requireUnsignedInteger(
        payment.amount_wei, "payment_amount"
    );

    if (amount === 0n) {
        throw new Error("invalid_payment_amount");
    }

    const iface = new Interface(escrowABI);

    const data = iface.encodeFunctionData(
        "releaseFromAuthor",
        [
            obligation.author_wallet,
            payment.recipient_wallet,
            amount,
            payment.payment_reason
        ]
    );

    const feeData = await provider.getFeeData();

    if (
        typeof feeData.maxFeePerGas !== "bigint" ||
        typeof feeData.maxPriorityFeePerGas !== "bigint" ||
        feeData.maxFeePerGas <= 0n ||
        feeData.maxPriorityFeePerGas < 0n ||
        feeData.maxPriorityFeePerGas >
            feeData.maxFeePerGas
    ) {
        throw new Error("invalid_network_fee_data");
    }

    if (feeData.maxFeePerGas > maximumFeePerGas) {
        throw new Error("maximum_fee_per_gas_exceeded");
    }

    if (
        feeData.maxPriorityFeePerGas >
        maximumPriorityFee
    ) {
        throw new Error("maximum_priority_fee_exceeded");
    }

    const simulation = {
        from: environment.signerAddress,
        to: environment.escrowAddress,
        value: 0n,
        data,
        type: 2,
        maxFeePerGas: feeData.maxFeePerGas,
        maxPriorityFeePerGas:
            feeData.maxPriorityFeePerGas
    };

    await provider.call(simulation);

    const estimatedGas =
        await provider.estimateGas(simulation);

    if (
        typeof estimatedGas !== "bigint" ||
        estimatedGas <= 0n
    ) {
        throw new Error("invalid_gas_estimate");
    }

    const gasLimit = (
        estimatedGas * BigInt(10000 + bufferBps) +
        9999n
    ) / 10000n;

    if (gasLimit > maximumGasLimit) {
        throw new Error("maximum_gas_limit_exceeded");
    }

    const maximumGasCost =
        gasLimit * feeData.maxFeePerGas;

    const funding = await verifyPaymentFunding({
        provider,
        environment,
        obligation,
        payment,
        maximumGasCostWei: maximumGasCost.toString(),
        gasBudgetWei: gasBudget.toString()
    });

    const latestNonce =
        await provider.getTransactionCount(
            environment.signerAddress, "latest"
        );

    const pendingNonce =
        await provider.getTransactionCount(
            environment.signerAddress, "pending"
        );

    if (
        !Number.isSafeInteger(latestNonce) ||
        !Number.isSafeInteger(pendingNonce) ||
        latestNonce < 0 ||
        pendingNonce < 0
    ) {
        throw new Error("invalid_network_nonce");
    }

    if (
        BigInt(latestNonce) !== nonce ||
        BigInt(pendingNonce) !== nonce
    ) {
        throw new Error(
            "signer_nonce_requires_reconciliation"
        );
    }

    const transaction = Object.freeze({
        type: 2,
        chainId: BigInt(environment.chainId),
        nonce: Number(nonce),
        to: environment.escrowAddress,
        value: 0n,
        data,
        gasLimit,
        maxFeePerGas: feeData.maxFeePerGas,
        maxPriorityFeePerGas:
            feeData.maxPriorityFeePerGas
    });

    return Object.freeze({
        transaction,
        estimatedGas: estimatedGas.toString(),
        bufferedGas: gasLimit.toString(),
        maximumGasCostWei: maximumGasCost.toString(),
        funding
    });
}


export async function reconcilePersistedTransaction({
    provider,
    persisted
}) {
    if (
        typeof persisted.txHash !== "string" ||
        !/^0x[a-fA-F0-9]{64}$/.test(persisted.txHash)
    ) {
        throw new Error("invalid_persisted_transaction_hash");
    }

    if (![
        "signed",
        "broadcast",
        "confirmed",
        "finalized",
        "reverted",
        "superseded",
        "blocked"
    ].includes(persisted.status)) {
        throw new Error("invalid_persisted_transaction_status");
    }

    const expectedChain = requireUnsignedInteger(
        persisted.chainId, "chain_id"
    );

    const reservedNonce = requireUnsignedInteger(
        persisted.nonce, "nonce"
    );

    const signerAddress = normalizeAddress(
        persisted.signerAddress
    );

    const txHash = persisted.txHash.toLowerCase();

    const network = await provider.getNetwork();

    if (network.chainId !== expectedChain) {
        throw new Error("blockchain_chain_mismatch");
    }

    function result(action, reason, extra = {}) {
        return Object.freeze({
            action,
            reason,
            txHash,
            nonce: reservedNonce.toString(),
            ...extra
        });
    }

    if ([
        "blocked",
        "superseded"
    ].includes(persisted.status)) {
        return result(
            "blocked",
            "persisted_transaction_requires_manual_reconciliation"
        );
    }

    const receipt =
        await provider.getTransactionReceipt(txHash);

    if (receipt) {
        if (
            receipt.hash.toLowerCase() !== txHash ||
            normalizeAddress(receipt.from) !== signerAddress
        ) {
            throw new Error("receipt_identity_mismatch");
        }

        if (
            !Number.isSafeInteger(receipt.blockNumber) ||
            receipt.blockNumber < 0 ||
            !/^0x[a-fA-F0-9]{64}$/.test(receipt.blockHash)
        ) {
            throw new Error("invalid_receipt_block");
        }

        const canonicalBlock = await provider.getBlock(
            receipt.blockNumber
        );

        if (
            !canonicalBlock ||
            canonicalBlock.hash.toLowerCase() !==
                receipt.blockHash.toLowerCase()
        ) {
            return result(
                "wait",
                "receipt_not_canonical"
            );
        }

        if (receipt.status !== 0 && receipt.status !== 1) {
            throw new Error("invalid_receipt_status");
        }

        return result(
            "verify_receipt",
            receipt.status === 1
                ? "successful_receipt_found"
                : "reverted_receipt_found",
            {
                receiptStatus: receipt.status,
                blockNumber: receipt.blockNumber,
                blockHash: receipt.blockHash
            }
        );
    }

    const transaction =
        await provider.getTransaction(txHash);

    if (transaction) {
        if (
            transaction.hash.toLowerCase() !== txHash ||
            normalizeAddress(transaction.from) !==
                signerAddress ||
            transaction.chainId !== expectedChain ||
            !Number.isSafeInteger(transaction.nonce) ||
            BigInt(transaction.nonce) !== reservedNonce
        ) {
            throw new Error(
                "network_transaction_identity_mismatch"
            );
        }

        return result(
            "wait",
            transaction.blockNumber === null
                ? "transaction_pending"
                : "transaction_mined_receipt_unavailable"
        );
    }

    const latestNonce =
        await provider.getTransactionCount(
            signerAddress, "latest"
        );

    const pendingNonce =
        await provider.getTransactionCount(
            signerAddress, "pending"
        );

    if (
        !Number.isSafeInteger(latestNonce) ||
        !Number.isSafeInteger(pendingNonce) ||
        latestNonce < 0 ||
        pendingNonce < 0
    ) {
        throw new Error("invalid_network_nonce");
    }

    const nonceState = {
        latestNonce: latestNonce.toString(),
        pendingNonce: pendingNonce.toString()
    };

    if (pendingNonce < latestNonce) {
        return result(
            "wait",
            "inconsistent_network_nonce_state",
            nonceState
        );
    }

    if (BigInt(latestNonce) > reservedNonce) {
        return result(
            "blocked",
            "reserved_nonce_consumed_transaction_unknown",
            nonceState
        );
    }

    if (BigInt(pendingNonce) > reservedNonce) {
        return result(
            "wait",
            "reserved_nonce_pending_transaction_unknown",
            nonceState
        );
    }

    if (BigInt(latestNonce) < reservedNonce) {
        return result(
            "wait",
            "earlier_signer_nonce_unresolved",
            nonceState
        );
    }

    if (![
        "signed",
        "broadcast"
    ].includes(persisted.status)) {
        return result(
            "blocked",
            "previous_receipt_no_longer_available",
            nonceState
        );
    }

    return result(
        "broadcast_candidate",
        "transaction_unknown_reserved_nonce_available",
        nonceState
    );
}


const releasedEventInterface = new Interface([
    "event Released(address indexed author, address indexed recipient, uint256 amount, string reason)"
]);

export async function verifySettlementReceipt({
    provider,
    persisted,
    reservation,
    obligation,
    payment
}) {
    const validated = validateSignedTransaction({
        signedTransaction: persisted.signedTransaction,
        reservation,
        obligation,
        payment
    });

    function result(action, reason, extra = {}) {
        return Object.freeze({
            action,
            reason,
            txHash: validated.txHash,
            paymentId: payment.id,
            obligationId: obligation.id,
            ...extra
        });
    }

    function validHash(value) {
        return typeof value === "string" &&
            /^0x[a-fA-F0-9]{64}$/.test(value);
    }

    function sameHash(a, b) {
        return validHash(a) &&
            validHash(b) &&
            a.toLowerCase() === b.toLowerCase();
    }

    function validBlockNumber(value) {
        return Number.isSafeInteger(value) &&
            value >= 0;
    }

    if (
        !sameHash(persisted.txHash, validated.txHash) ||
        persisted.chainId !== validated.chainId ||
        persisted.nonce !== validated.nonce ||
        normalizeAddress(persisted.signerAddress) !==
            validated.signerAddress
    ) {
        return result(
            "blocked",
            "persisted_transaction_integrity_mismatch"
        );
    }

    if (![
        "signed",
        "broadcast",
        "confirmed",
        "finalized"
    ].includes(persisted.status)) {
        return result(
            "blocked",
            "persisted_transaction_not_verifiable"
        );
    }

    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(validated.chainId)) {
        return result(
            "blocked",
            "blockchain_chain_mismatch"
        );
    }

    const receipt = await provider.getTransactionReceipt(
        validated.txHash
    );

    if (!receipt) {
        return result(
            persisted.status === "finalized"
                ? "blocked" : "wait",
            "receipt_unavailable"
        );
    }

    const escrowAddress = normalizeAddress(
        obligation.escrow_address
    );

    if (
        !sameHash(receipt.hash, validated.txHash) ||
        !receipt.from ||
        !receipt.to ||
        normalizeAddress(receipt.from) !==
            validated.signerAddress ||
        normalizeAddress(receipt.to) !== escrowAddress
    ) {
        return result(
            "blocked",
            "receipt_identity_mismatch"
        );
    }

    if (
        !validBlockNumber(receipt.blockNumber) ||
        !validHash(receipt.blockHash) ||
        ![0, 1].includes(receipt.status) ||
        !Array.isArray(receipt.logs)
    ) {
        return result(
            "blocked",
            "invalid_receipt"
        );
    }

    const blockEvidence = {
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash.toLowerCase(),
        receiptStatus: receipt.status
    };

    const canonicalBlock = await provider.getBlock(
        receipt.blockNumber
    );

    if (
        !canonicalBlock ||
        canonicalBlock.number !== receipt.blockNumber ||
        !sameHash(
            canonicalBlock.hash,
            receipt.blockHash
        )
    ) {
        return result(
            persisted.status === "finalized"
                ? "blocked" : "wait",
            "receipt_not_canonical",
            blockEvidence
        );
    }

    const finalizedBlock = await provider.getBlock(
        "finalized"
    );

    if (
        !finalizedBlock ||
        !validBlockNumber(finalizedBlock.number) ||
        !validHash(finalizedBlock.hash)
    ) {
        return result(
            "wait",
            "finalized_block_unavailable",
            blockEvidence
        );
    }

    if (receipt.blockNumber > finalizedBlock.number) {
        return result(
            persisted.status === "finalized"
                ? "blocked" : "wait",
            "receipt_not_finalized",
            blockEvidence
        );
    }

    const releasedTopic = releasedEventInterface
        .getEvent("Released").topicHash.toLowerCase();

    const releasedLogs = receipt.logs.filter(log =>
        normalizeAddress(log.address) === escrowAddress &&
        Array.isArray(log.topics) &&
        typeof log.topics[0] === "string" &&
        log.topics[0].toLowerCase() === releasedTopic
    );

    if (receipt.status === 0) {
        return result(
            "blocked",
            releasedLogs.length
                ? "reverted_receipt_contains_release"
                : "finalized_transaction_reverted",
            blockEvidence
        );
    }

    if (releasedLogs.length !== 1) {
        return result(
            "blocked",
            releasedLogs.length === 0
                ? "released_event_missing"
                : "multiple_released_events",
            blockEvidence
        );
    }

    const log = releasedLogs[0];

    if (
        !sameHash(log.transactionHash, validated.txHash) ||
        !sameHash(log.blockHash, receipt.blockHash) ||
        log.blockNumber !== receipt.blockNumber ||
        !validBlockNumber(log.index) ||
        log.removed === true
    ) {
        return result(
            "blocked",
            "released_event_identity_mismatch",
            blockEvidence
        );
    }

    let decoded;

    try {
        decoded = releasedEventInterface.parseLog({
            topics: log.topics,
            data: log.data
        });
    } catch {
        return result(
            "blocked",
            "released_event_decode_failed",
            blockEvidence
        );
    }

    if (
        !decoded ||
        decoded.name !== "Released"
    ) {
        return result(
            "blocked",
            "invalid_released_event",
            blockEvidence
        );
    }

    const [author, recipient, amount, reason] =
        decoded.args;

    if (
        normalizeAddress(author) !==
            normalizeAddress(obligation.author_wallet) ||
        normalizeAddress(recipient) !==
            normalizeAddress(payment.recipient_wallet) ||
        amount !== BigInt(payment.amount_wei) ||
        reason !== payment.payment_reason
    ) {
        return result(
            "blocked",
            "released_event_payment_mismatch",
            blockEvidence
        );
    }

    
    const gasUsed = receipt.gasUsed;
    const effectiveGasPrice = receipt.gasPrice;

    if (
        typeof gasUsed !== "bigint" ||
        gasUsed <= 0n ||
        typeof effectiveGasPrice !== "bigint" ||
        effectiveGasPrice < 0n
    ) {
        return result(
            "blocked",
            "invalid_receipt_gas_evidence",
            blockEvidence
        );
    }

    if (
        gasUsed > BigInt(validated.gasLimit) ||
        effectiveGasPrice >
            BigInt(validated.maxFeePerGasWei)
    ) {
        return result(
            "blocked",
            "receipt_gas_limit_exceeded",
            blockEvidence
        );
    }

    const gasCost = gasUsed * effectiveGasPrice;

    if (
        gasCost >
        BigInt(validated.maximumGasCostWei)
    ) {
        return result(
            "blocked",
            "receipt_gas_budget_exceeded",
            blockEvidence
        );
    }

    const finalityAnchor = await provider.getBlock(
        finalizedBlock.number
    );

    const canonicalRecheck = await provider.getBlock(
        receipt.blockNumber
    );

    const receiptRecheck =
        await provider.getTransactionReceipt(
            validated.txHash
        );

    function receiptFingerprint(value) {
        return JSON.stringify({
            hash: value.hash,
            gasUsed:
                typeof value.gasUsed === "bigint"
                    ? value.gasUsed.toString()
                    : null,
            gasPrice:
                typeof value.gasPrice === "bigint"
                    ? value.gasPrice.toString()
                    : null,
            from: value.from,
            to: value.to,
            status: value.status,
            blockNumber: value.blockNumber,
            blockHash: value.blockHash,
            logs: value.logs.map(entry => ({
                address: entry.address,
                topics: entry.topics,
                data: entry.data,
                index: entry.index,
                blockNumber: entry.blockNumber,
                blockHash: entry.blockHash,
                transactionHash: entry.transactionHash,
                removed: entry.removed
            }))
        });
    }

    if (
        !finalityAnchor ||
        finalityAnchor.number !== finalizedBlock.number ||
        !sameHash(
            finalityAnchor.hash,
            finalizedBlock.hash
        ) ||
        !canonicalRecheck ||
        canonicalRecheck.number !== receipt.blockNumber ||
        !sameHash(
            canonicalRecheck.hash,
            receipt.blockHash
        ) ||
        !receiptRecheck ||
        !Array.isArray(receiptRecheck.logs) ||
        receiptFingerprint(receiptRecheck) !==
            receiptFingerprint(receipt)
    ) {
        return result(
            "blocked",
            "contradictory_finality_evidence",
            blockEvidence
        );
    }

    return result(
        "finalized",
        "settlement_receipt_verified",
        {
            ...blockEvidence,
            chainId: validated.chainId,
            signerAddress: validated.signerAddress,
            escrowAddress,
            nonce: validated.nonce,
            finalizedBlockNumber: finalizedBlock.number,
            finalizedBlockHash:
                finalizedBlock.hash.toLowerCase(),
            logIndex: log.index,
            author: normalizeAddress(author),
            recipient: normalizeAddress(recipient),
            amountWei: amount.toString(),
        gasUsed: gasUsed.toString(),
        effectiveGasPriceWei:
            effectiveGasPrice.toString(),
        gasCostWei: gasCost.toString(),
            paymentReason: reason
        }
    );
}
