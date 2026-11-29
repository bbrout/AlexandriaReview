// Alexandria Review
// Step 336H-75F
// Independent historical finality verification.

function validateBlockNumber(value, name) {
    if (
        !Number.isSafeInteger(value) ||
        value < 0
    ) {
        throw new Error("invalid_" + name);
    }

    return value;
}

function validateHash(value, name) {
    if (
        typeof value !== "string" ||
        !/^0x[0-9a-fA-F]{64}$/.test(value)
    ) {
        throw new Error("invalid_" + name);
    }

    return value.toLowerCase();
}

export async function verifyHistoricalFinality({
    provider,
    chainId,
    finalizedBlockNumber,
    finalizedBlockHash
}) {
    if (
        typeof chainId !== "string" ||
        !/^[1-9][0-9]*$/.test(chainId)
    ) {
        throw new Error("invalid_chain_id");
    }

    const number = validateBlockNumber(
        finalizedBlockNumber,
        "historical_finality_block_number"
    );

    const hash = validateHash(
        finalizedBlockHash,
        "historical_finality_block_hash"
    );

    const network = await provider.getNetwork();

    if (network.chainId.toString() !== chainId) {
        throw new Error("blockchain_chain_mismatch");
    }

    const finalized = await provider.getBlock(
        "finalized"
    );

    if (!finalized) {
        throw new Error("finalized_block_unavailable");
    }

    const observedNumber = validateBlockNumber(
        finalized.number,
        "observed_finality_block_number"
    );

    const observedHash = validateHash(
        finalized.hash,
        "observed_finality_block_hash"
    );

    if (observedNumber < number) {
        throw new Error("historical_block_not_finalized");
    }

    if (
        observedNumber === number &&
        observedHash !== hash
    ) {
        throw new Error("historical_finality_hash_mismatch");
    }

    const historical = await provider.getBlock(number);

    if (
        !historical ||
        historical.number !== number ||
        validateHash(
            historical.hash,
            "canonical_historical_hash"
        ) !== hash
    ) {
        throw new Error("historical_finality_not_canonical");
    }

    // Recheck the observed finality checkpoint.

    const finalizedAgain = await provider.getBlock(
        observedNumber
    );

    if (
        !finalizedAgain ||
        finalizedAgain.number !== observedNumber ||
        validateHash(
            finalizedAgain.hash,
            "rechecked_finality_hash"
        ) !== observedHash
    ) {
        throw new Error("observed_finality_changed");
    }

    // Recheck the original historical checkpoint.

    const historicalAgain = await provider.getBlock(
        number
    );

    if (
        !historicalAgain ||
        historicalAgain.number !== number ||
        validateHash(
            historicalAgain.hash,
            "rechecked_historical_hash"
        ) !== hash
    ) {
        throw new Error("historical_finality_changed");
    }

    const networkAgain = await provider.getNetwork();

    if (
        networkAgain.chainId.toString() !== chainId
    ) {
        throw new Error("blockchain_chain_mismatch");
    }

    return Object.freeze({
        action: "historical_finality_verified",
        chainId,
        finalizedBlockNumber: number,
        finalizedBlockHash: hash,
        observedFinalizedBlockNumber: observedNumber,
        observedFinalizedBlockHash: observedHash
    });
}
