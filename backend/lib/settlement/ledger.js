const WEI_PER_ETH = 10n ** 18n;

export function ethToWeiExact(value) {
    if (
        typeof value !== "string" ||
        !/^-?[0-9]+(?:\.[0-9]{1,18})?$/.test(value)
    ) {
        throw new Error("invalid_ledger_eth");
    }

    const negative = value.startsWith("-");
    const unsigned = negative ? value.slice(1) : value;

    const [whole, fraction = ""] = unsigned.split(".");

    const wei =
        BigInt(whole) * WEI_PER_ETH +
        BigInt(fraction.padEnd(18, "0"));

    return negative ? -wei : wei;
}

export function weiToEthExact(value) {
    if (typeof value !== "bigint") {
        throw new Error("invalid_ledger_wei");
    }

    const negative = value < 0n;
    const absolute = negative ? -value : value;

    const whole = absolute / WEI_PER_ETH;
    const fraction = absolute % WEI_PER_ETH;

    return (
        (negative ? "-" : "") +
        whole.toString() +
        "." +
        fraction.toString().padStart(18, "0")
    );
}

export function calculateLedgerPayment({
    balanceEth,
    lockedEth,
    availableEth,
    amountWei,
    gasUsed,
    effectiveGasPriceWei
}) {
    function unsigned(value, name) {
        if (
            typeof value !== "string" ||
            !/^(0|[1-9][0-9]*)$/.test(value)
        ) {
            throw new Error("invalid_" + name);
        }

        return BigInt(value);
    }

    const balance = ethToWeiExact(balanceEth);
    const locked = ethToWeiExact(lockedEth);
    const available = ethToWeiExact(availableEth);

    const amount = unsigned(amountWei, "payment_amount");

    const gas = unsigned(gasUsed, "gas_used");

    const gasPrice = unsigned(
        effectiveGasPriceWei,
        "effective_gas_price"
    );

    if (amount === 0n) {
        throw new Error("zero_payment_amount");
    }

    if (gas === 0n) {
        throw new Error("zero_gas_used");
    }

    if (balance < 0n || locked < 0n) {
        throw new Error("negative_ledger_balance");
    }

    if (balance - locked !== available) {
        throw new Error("ledger_balance_inconsistent");
    }

    if (available < 0n) {
        throw new Error("author_escrow_shortfall");
    }

    if (balance < amount) {
        throw new Error("insufficient_ledger_balance");
    }

    if (locked < amount) {
        throw new Error("insufficient_locked_balance");
    }

    const newBalance = balance - amount;
    const newLocked = locked - amount;
    const newAvailable = newBalance - newLocked;

    const gasCost = gas * gasPrice;

    if (newAvailable !== available) {
        throw new Error("ledger_conservation_failure");
    }

    return Object.freeze({
        amountWei: amount.toString(),
        amountEth: weiToEthExact(amount),

        debitEth: weiToEthExact(amount),
        creditEth: weiToEthExact(0n),
        grossEth: weiToEthExact(amount),

        gasUsed: gas.toString(),
        effectiveGasPriceWei: gasPrice.toString(),
        gasCostWei: gasCost.toString(),
        gasEth: weiToEthExact(gasCost),

        lockDeltaEth: weiToEthExact(-amount),

        previousBalanceEth: weiToEthExact(balance),
        previousLockedEth: weiToEthExact(locked),
        previousAvailableEth: weiToEthExact(available),

        runningBalanceEth: weiToEthExact(newBalance),
        runningLockedEth: weiToEthExact(newLocked),
        runningAvailableEth: weiToEthExact(newAvailable)
    });
}
