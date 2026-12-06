import { getAddress, ZeroAddress } from 'ethers';

import {
    ethToWei
} from '../settlement/amounts.js';

function require(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

function wallet(value) {
    const address = getAddress(value);

    require(
        address !== ZeroAddress,
        'zero_financial_wallet'
    );

    return address;
}

export function createFinancialTermsLoader({
    env = process.env
} = {}) {
    return async function loadFinancialTerms(
        conn,
        {
            authorId,
            reviewerId,
            journalId,
            authorWallet
        }
    ) {
        const chainId = String(env.CHAIN_ID || '');

        require(
            chainId === '11155111',
            'unsupported_escrow_chain'
        );

        const escrowAddress = wallet(
            env.ESCROW_CONTRACT_ADDRESS
        );

        const [reviewers] = await conn.query(`
            SELECT wallet_address
            FROM reviewers
            WHERE id = ?
            FOR UPDATE
        `, [reviewerId]);

        require(
            reviewers.length === 1,
            'financial_reviewer_not_found'
        );

        const [journals] = await conn.query(`
            SELECT wallet_address, status
            FROM journals
            WHERE id = ?
            FOR UPDATE
        `, [journalId]);

        require(
            journals.length === 1 &&
            journals[0].status === 'active',
            'financial_journal_not_active'
        );

        const [settings] = await conn.query(`
            SELECT setting_name, setting_value
            FROM admin_settings
            WHERE setting_name IN (
                'ar_fee_eth',
                'ar_fee_wallet'
            )
            ORDER BY setting_name
            FOR UPDATE
        `);

        require(
            settings.length === 2 &&
            new Set(
                settings.map(row => row.setting_name)
            ).size === 2,
            'financial_settings_missing_or_duplicate'
        );

        const config = Object.fromEntries(
            settings.map(row => [
                row.setting_name,
                row.setting_value
            ])
        );

        require(
            ethToWei(config.ar_fee_eth) >= 0n,
            'invalid_ar_fee'
        );

        return Object.freeze({
            chainId,
            escrowAddress,
            authorId,
            authorWallet: wallet(authorWallet),
            reviewerWallet: wallet(
                reviewers[0].wallet_address
            ),
            journalWallet: wallet(
                journals[0].wallet_address
            ),
            arWallet: wallet(config.ar_fee_wallet),
            arFeeEth: config.ar_fee_eth
        });
    };
}
