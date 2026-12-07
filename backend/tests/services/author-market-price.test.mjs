import test from 'node:test';
import assert from 'node:assert/strict';

import {
    pricesCross
} from '../../lib/authorReviewerMarketCore.js';

const cases = [
    ['0.1', '0.1', true],
    ['0.1', '0.09', true],
    ['0.09', '0.1', false],
    ['0.000000000000000001', '0.000000000000000001', true],
    ['0.100000000000000001', '0.100000000000000002', false],
    ['0.100000000000000002', '0.100000000000000001', true],
    ['0.1', '0', false],
    ['0', '0', false],
    ['0.1', '-0.01', false],
    ['invalid', '0.1', false],
    ['0.1', 'invalid', false],
    ['0.1', '0.0000000000000000001', false]
];

for (const [bid, ask, expected] of cases) {
    test(`bid ${bid}, ask ${ask}: ${expected}`, () => {
        assert.equal(
            pricesCross(
                { bid_eth: bid },
                { starting_ask_eth: ask }
            ),
            expected
        );
    });
}
