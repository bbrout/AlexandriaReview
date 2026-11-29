const WEI_PER_ETH = 10n ** 18n;
const BASIS_POINTS = 10000n;
const MAX_LEDGER_WEI = 10n ** 36n - 1n;

export function ethToWei(value) {
    if (typeof value !== "string") {
        throw new TypeError("ETH amount must be a decimal string");
    }

    const match = value.trim().match(
        /^(-?)(\d+)(?:\.(\d{1,18}))?$/
    );

    if (!match) {
        throw new Error("invalid_eth_amount");
    }

    const [, sign, whole, fraction = ""] = match;

    const magnitude =
        BigInt(whole) * WEI_PER_ETH +
        BigInt(fraction.padEnd(18, "0"));

    if (magnitude > MAX_LEDGER_WEI) {
        throw new RangeError("ledger_amount_overflow");
    }

    return sign === "-" ? -magnitude : magnitude;
}

export function weiToEth(value) {
    if (typeof value !== "bigint") {
        throw new TypeError("Wei amount must be BigInt");
    }

    const negative = value < 0n;
    const magnitude = negative ? -value : value;

    if (magnitude > MAX_LEDGER_WEI) {
        throw new RangeError("ledger_amount_overflow");
    }

    const whole = magnitude / WEI_PER_ETH;
    const fraction = magnitude % WEI_PER_ETH;

    return (
        (negative ? "-" : "") +
        whole.toString() +
        "." +
        fraction.toString().padStart(18, "0")
    );
}

export function percentToBasisPoints(value) {
    if (typeof value !== "string") {
        throw new TypeError("Percentage must be a decimal string");
    }

    const match = value.trim().match(
        /^(\d+)(?:\.(\d{1,2}))?$/
    );

    if (!match) {
        throw new Error("invalid_commission_percentage");
    }

    const [, whole, fraction = ""] = match;

    const result =
        BigInt(whole) * 100n +
        BigInt(fraction.padEnd(2, "0"));

    if (result > BASIS_POINTS) {
        throw new RangeError("commission_out_of_range");
    }

    return result;
}

export function calculateSettlement({
    contractEth,
    arFeeEth,
    journalPercent
}) {
    const contractWei = ethToWei(contractEth);
    const arWei = ethToWei(arFeeEth);
    const journalBps = percentToBasisPoints(journalPercent);

    if (contractWei <= 0n) {
        throw new Error("invalid_contract_value");
    }

    if (arWei < 0n || arWei > contractWei) {
        throw new Error("invalid_ar_fee");
    }

    const distributableWei = contractWei - arWei;

    const journalWei =
        distributableWei * journalBps / BASIS_POINTS;

    const reviewerWei = distributableWei - journalWei;

    if (reviewerWei + journalWei + arWei !== contractWei) {
        throw new Error("settlement_conservation_failure");
    }

    return Object.freeze({
        contractWei,
        arWei,
        journalBps,
        distributableWei,
        journalWei,
        reviewerWei
    });
}
