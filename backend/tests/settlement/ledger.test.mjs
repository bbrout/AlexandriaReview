import assert from "node:assert/strict";

import {
    ethToWeiExact,
    weiToEthExact,
    calculateLedgerPayment
} from "../../lib/settlement/ledger.js";

let passed = 0;

function test(name, fn) {
    fn();
    passed++;
    console.log("PASS:", name);
}

function fixture(overrides = {}) {
    return {
        balanceEth: "0.074000000000000000",
        lockedEth: "0.070000000000000000",
        availableEth: "0.004000000000000000",
        amountWei: "60280000000000000",
        gasUsed: "44434",
        effectiveGasPriceWei: "971508417",
        ...overrides
    };
}

test("One wei conversion", () => {
    assert.equal(
        ethToWeiExact("0.000000000000000001"),
        1n
    );
});

test("Negative one wei conversion", () => {
    assert.equal(
        ethToWeiExact("-0.000000000000000001"),
        -1n
    );
});

test("Zero conversion", () => {
    assert.equal(ethToWeiExact("0"), 0n);

    assert.equal(
        weiToEthExact(0n),
        "0.000000000000000000"
    );
});

test("Full decimal precision retained", () => {
    const value =
        "999999999999999999.999999999999999999";

    assert.equal(
        weiToEthExact(ethToWeiExact(value)),
        value
    );
});

test("Numeric ETH input rejected", () => {
    assert.throws(
        () => ethToWeiExact(0.074),
        /invalid_ledger_eth/
    );
});

test("Excessive decimal precision rejected", () => {
    assert.throws(
        () => ethToWeiExact("0.0000000000000000001"),
        /invalid_ledger_eth/
    );
});

test("Scientific notation rejected", () => {
    assert.throws(
        () => ethToWeiExact("1e-18"),
        /invalid_ledger_eth/
    );
});

test("Malformed ETH rejected", () => {
    for (const value of [
        "",
        "NaN",
        "Infinity",
        " 0.074",
        "0.074 ",
        null,
        undefined
    ]) {
        assert.throws(
            () => ethToWeiExact(value),
            /invalid_ledger_eth/
        );
    }
});

test("Non-BigInt wei rejected", () => {
    assert.throws(
        () => weiToEthExact("1"),
        /invalid_ledger_wei/
    );
});

test("Reviewer payment calculated exactly", () => {
    const r = calculateLedgerPayment(fixture());

    assert.equal(
        r.runningBalanceEth,
        "0.013720000000000000"
    );

    assert.equal(
        r.runningLockedEth,
        "0.009720000000000000"
    );

    assert.equal(
        r.runningAvailableEth,
        "0.004000000000000000"
    );
});

test("Gas expenditure calculated exactly", () => {
    const r = calculateLedgerPayment(fixture());

    assert.equal(
        r.gasCostWei,
        "43168005000978"
    );

    assert.equal(
        r.gasEth,
        "0.000043168005000978"
    );
});

test("Gas not deducted from author escrow", () => {
    const r = calculateLedgerPayment(fixture());

    assert.equal(
        ethToWeiExact(r.previousBalanceEth) -
        ethToWeiExact(r.runningBalanceEth),
        BigInt(r.amountWei)
    );
});

test("Historical ten-wei discrepancy detected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            availableEth:
                "0.003999999999999990"
        })),
        /ledger_balance_inconsistent/
    );
});

test("Zero payment rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            amountWei: "0"
        })),
        /zero_payment_amount/
    );
});

test("Negative payment rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            amountWei: "-1"
        })),
        /invalid_payment_amount/
    );
});

test("Numeric payment rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            amountWei: 100
        })),
        /invalid_payment_amount/
    );
});

test("Zero gas consumption rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            gasUsed: "0"
        })),
        /zero_gas_used/
    );
});

test("Negative gas price rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            effectiveGasPriceWei: "-1"
        })),
        /invalid_effective_gas_price/
    );
});

test("Negative running balance rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            balanceEth: "-0.001"
        })),
        /negative_ledger_balance/
    );
});

test("Negative locked balance rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            lockedEth: "-0.001"
        })),
        /negative_ledger_balance/
    );
});

test("Escrow shortfall detected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            balanceEth: "0.060",
            lockedEth: "0.070",
            availableEth: "-0.010"
        })),
        /author_escrow_shortfall/
    );
});

test("Insufficient running balance rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            amountWei: "75000000000000000"
        })),
        /insufficient_ledger_balance/
    );
});

test("Insufficient locked balance rejected", () => {
    assert.throws(
        () => calculateLedgerPayment(fixture({
            amountWei: "71000000000000000"
        })),
        /insufficient_locked_balance/
    );
});

test("Complete locked balance payment", () => {
    const r = calculateLedgerPayment(fixture({
        amountWei: "70000000000000000"
    }));

    assert.equal(
        r.runningLockedEth,
        "0.000000000000000000"
    );

    assert.equal(
        r.runningBalanceEth,
        "0.004000000000000000"
    );
});

test("One-wei payment remains exact", () => {
    const r = calculateLedgerPayment(fixture({
        amountWei: "1"
    }));

    assert.equal(
        r.runningBalanceEth,
        "0.073999999999999999"
    );

    assert.equal(
        r.runningLockedEth,
        "0.069999999999999999"
    );

    assert.equal(
        r.runningAvailableEth,
        "0.004000000000000000"
    );
});

test("Complete three-payment contract settlement", () => {
    let current = fixture();

    const amounts = [
        "60280000000000000",
        "8220000000000000",
        "1500000000000000"
    ];

    for (const amountWei of amounts) {
        const r = calculateLedgerPayment({
            ...current,
            amountWei
        });

        current = {
            ...current,
            balanceEth: r.runningBalanceEth,
            lockedEth: r.runningLockedEth,
            availableEth: r.runningAvailableEth
        };
    }

    assert.equal(
        current.balanceEth,
        "0.004000000000000000"
    );

    assert.equal(
        current.lockedEth,
        "0.000000000000000000"
    );

    assert.equal(
        current.availableEth,
        "0.004000000000000000"
    );
});

test("Calculation result immutable", () => {
    assert.equal(
        Object.isFrozen(
            calculateLedgerPayment(fixture())
        ),
        true
    );
});

console.log(
    `ALL ${passed} LEDGER ARITHMETIC TESTS PASSED`
);
