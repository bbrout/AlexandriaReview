import test from 'node:test';
import assert from 'node:assert/strict';

import {
    calculateReservation
} from '../../lib/services/contract-activation.js';

const baseline = {
    balanceEth: '0.074',
    lockedEth: '0',
    availableEth: '0.074',
    contractEth: '0.070'
};

test('Exact escrow reservation', () => {
    assert.deepEqual(
        calculateReservation(baseline),
        {
            balanceEth: '0.074000000000000000',
            lockedEth: '0.070000000000000000',
            availableEth: '0.004000000000000000',
            contractEth: '0.070000000000000000'
        }
    );
});

test('Existing reservations preserved', () => {
    const result = calculateReservation({
        ...baseline,
        lockedEth: '0.004',
        availableEth: '0.070'
    });

    assert.equal(
        result.lockedEth,
        '0.074000000000000000'
    );

    assert.equal(
        result.availableEth,
        '0.000000000000000000'
    );
});

test('One wei reservation', () => {
    const result = calculateReservation({
        ...baseline,
        contractEth: '0.000000000000000001'
    });

    assert.equal(
        result.availableEth,
        '0.073999999999999999'
    );
});

for (const [name, patch] of [
    [
        'One wei short',
        { contractEth: '0.074000000000000001' }
    ],
    [
        'Inconsistent ledger',
        { availableEth: '0.073' }
    ],
    [
        'Negative balance',
        { balanceEth: '-1' }
    ],
    [
        'Negative locked funds',
        { lockedEth: '-1' }
    ],
    [
        'Negative available funds',
        { availableEth: '-1' }
    ],
    [
        'Zero contract',
        { contractEth: '0' }
    ],
    [
        'Negative contract',
        { contractEth: '-0.001' }
    ],
    [
        'Floating point input',
        { contractEth: 0.07 }
    ],
    [
        'Sub-wei amount',
        { contractEth: '0.0000000000000000001' }
    ]
]) {
    test(name + ' rejected', () => {
        assert.throws(
            () => calculateReservation({
                ...baseline,
                ...patch
            })
        );
    });
}
