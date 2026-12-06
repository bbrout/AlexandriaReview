import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createFinancialTermsLoader
} from '../../lib/services/financial-terms.js';

const address = n =>
    '0x' + String(n).padStart(40, '0');

function fixture() {
    const env = {
        CHAIN_ID: '11155111',
        ESCROW_CONTRACT_ADDRESS: address(1)
    };

    const state = {
        reviewers: [
            { wallet_address: address(2) }
        ],
        journals: [
            {
                wallet_address: address(3),
                status: 'active'
            }
        ],
        settings: [
            {
                setting_name: 'ar_fee_eth',
                setting_value: '0.0015'
            },
            {
                setting_name: 'ar_fee_wallet',
                setting_value: address(4)
            }
        ]
    };

    const conn = {
        async query(sql) {
            assert.match(sql, /FOR UPDATE/);

            if (sql.includes('FROM reviewers')) {
                return [state.reviewers];
            }

            if (sql.includes('FROM journals')) {
                return [state.journals];
            }

            if (sql.includes('FROM admin_settings')) {
                return [state.settings];
            }

            throw new Error('Unexpected SQL');
        }
    };

    const input = {
        authorId: '14',
        reviewerId: '16',
        journalId: '7',
        authorWallet: address(5)
    };

    return {
        env,
        state,
        input,
        load: () =>
            createFinancialTermsLoader({ env })(
                conn, input
            )
    };
}

test('Financial terms loaded and frozen', async () => {
    const f = fixture();
    const result = await f.load();

    assert.equal(result.chainId, '11155111');
    assert.equal(result.arFeeEth, '0.0015');
    assert.equal(result.reviewerWallet, address(2));
    assert.equal(result.journalWallet, address(3));
    assert.equal(result.arWallet, address(4));
    assert.ok(Object.isFrozen(result));
});

for (const [name, mutate] of [
    [
        'Incorrect chain',
        f => f.env.CHAIN_ID = '1'
    ],
    [
        'Missing escrow address',
        f => delete f.env.ESCROW_CONTRACT_ADDRESS
    ],
    [
        'Missing reviewer',
        f => f.state.reviewers = []
    ],
    [
        'Invalid reviewer wallet',
        f => f.state.reviewers[0].wallet_address = 'bad'
    ],
    [
        'Inactive journal',
        f => f.state.journals[0].status = 'archived'
    ],
    [
        'Missing journal',
        f => f.state.journals = []
    ],
    [
        'Missing settings',
        f => f.state.settings.pop()
    ],
    [
        'Duplicate settings',
        f => f.state.settings[1].setting_name = 'ar_fee_eth'
    ],
    [
        'Invalid fee',
        f => f.state.settings[0].setting_value = '-0.01'
    ],
    [
        'Zero AR wallet',
        f => f.state.settings[1].setting_value = address(0)
    ],
    [
        'Invalid author wallet',
        f => f.input.authorWallet = 'bad'
    ]
]) {
    test(name + ' rejected', async () => {
        const f = fixture();

        mutate(f);

        await assert.rejects(f.load);
    });
}
