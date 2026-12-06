import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

import {
    JsonRpcProvider,
    Wallet,
    Contract,
    getAddress
} from 'ethers';

import {
    createSettlementRepository
} from '../../lib/settlement/repository.js';

import {
    executeSettlementStep
} from '../../lib/settlement/executor.js';

import {
    ethToWei,
    calculateSettlement
} from '../../lib/settlement/amounts.js';

import {
    verifyBlockchainEnvironment
} from '../../lib/settlement/blockchain.js';

dotenv.config({
    path: '/root/alexandria-review/.env',
    quiet: true
});

const db = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    connectionLimit: 2,
    supportBigNumbers: true,
    bigNumberStrings: true
});

const repository = createSettlementRepository(db);

const provider = new JsonRpcProvider(
    process.env.RPC_URL
);

const chainId = '11155111';

const escrowAddress = getAddress(
    process.env.ESCROW_CONTRACT_ADDRESS ||
    process.env.VITE_ESCROW_CONTRACT_ADDRESS
);

const signer = new Wallet(
    process.env.DEPLOYER_PRIVATE_KEY,
    provider
);

const expectedBytecodeHash =
    '0x3657f10ce3dc37387731fc9cef576f764d0d63965cc40332b96ba2f8f27905f3';

try {
    assert.equal(
        escrowAddress.toLowerCase(),
        '0xaf2f9405e70be0a9c112faf86e08de1ecb5d0146'
    );

    const environment =
        await verifyBlockchainEnvironment({
            provider,
            chainId,
            escrowAddress,
            signerAddress: signer.address,
            expectedBytecodeHash
        });

    console.log('PASS: Blockchain environment verified');

    const [authors] = await db.execute(`
        SELECT id, wallet
        FROM authors
        WHERE id = 14
    `);

    assert.equal(authors.length, 1);

    const authorWallet = getAddress(authors[0].wallet);

    const escrow = new Contract(
        escrowAddress,
        [
            'function balanceOf(address) view returns (uint256)'
        ],
        provider
    );

    const chainBalance = await escrow.balanceOf(
        authorWallet,
        { blockTag: environment.blockNumber }
    );

    assert.equal(chainBalance, ethToWei('0.074'));

    const latestNonce =
        await provider.getTransactionCount(
            signer.address, 'latest'
        );

    const pendingNonce =
        await provider.getTransactionCount(
            signer.address, 'pending'
        );

    assert.equal(latestNonce, pendingNonce);

    console.log('PASS: Escrow and nonce verified');

    await repository.withTransaction(async conn => {
        const [lockedAuthors] = await conn.execute(`
            SELECT id, wallet
            FROM authors
            WHERE id = 14
            FOR UPDATE
        `);

        assert.equal(lockedAuthors.length, 1);
        assert.equal(
            getAddress(lockedAuthors[0].wallet),
            authorWallet
        );

        const [rows] = await conn.execute(`
            SELECT *
            FROM author_escrow_transactions
            WHERE author_id = 14
            ORDER BY id DESC
            LIMIT 1
            FOR UPDATE
        `);

        assert.equal(rows.length, 1);

        const row = rows[0];

        const balance = ethToWei(
            row.running_balance_eth
        );

        const locked = ethToWei(
            row.running_locked_eth
        );

        const available = ethToWei(
            row.running_available_eth
        );

        assert.equal(balance, chainBalance);
        assert.equal(locked, ethToWei('0.07'));

        const discrepancy =
            balance - locked - available;

        if (discrepancy === 0n) {
            console.log(
                'PASS: Ledger already reconciled'
            );
            return;
        }

        assert.equal(String(row.id), '36');
        assert.equal(discrepancy, 10n);

        const [inserted] = await conn.execute(`
            INSERT INTO author_escrow_transactions (
                author_id,
                transaction_at,
                created_by,
                transaction_type,
                source_table,
                source_id,
                debit_eth,
                credit_eth,
                gross_eth,
                gas_eth,
                lock_delta_eth,
                running_balance_eth,
                running_locked_eth,
                running_available_eth,
                notes,
                tx_hash,
                wallet_address
            ) VALUES (
                14,
                NOW(),
                'manual_reconciliation',
                'journal_entry',
                'author_escrow_transactions',
                36,
                0,
                0,
                NULL,
                NULL,
                0,
                '0.074000000000000000',
                '0.070000000000000000',
                '0.004000000000000000',
                ?,
                NULL,
                ?
            )
        `, [
            'Corrects 10-wei available-balance arithmetic discrepancy in ledger entry 36. Escrow balance independently verified against Sepolia. No change to total balance or reserved funds. No blockchain transaction.',
            authorWallet
        ]);

        assert.equal(inserted.affectedRows, 1);

        console.log(
            'PASS: Reconciliation journal entry inserted',
            String(inserted.insertId)
        );
    });

    const [terms] = await db.execute(`
        SELECT
            arc.id AS contract_id,
            arc.author_id,
            arc.reviewer_id,
            arc.selected_journal_id AS journal_id,
            arc.agreed_eth,
            arc.contract_status,
            arc.escrow_locked,
            arc.reviewer_paid_eth,
            arc.journal_paid_eth,
            arc.ar_paid_eth,
            a.wallet AS author_wallet,
            r.wallet_address AS reviewer_wallet,
            j.wallet_address AS journal_wallet,
            rjc.id AS agreement_id,
            rjc.agreed_percent
        FROM author_reviewer_contracts arc
        JOIN authors a
          ON a.id = arc.author_id
        JOIN reviewers r
          ON r.id = arc.reviewer_id
        JOIN journals j
          ON j.id = arc.selected_journal_id
        JOIN reviewer_journal_contracts rjc
          ON rjc.reviewer_id = arc.reviewer_id
         AND rjc.journal_id = arc.selected_journal_id
         AND rjc.contract_status = 'active'
        WHERE arc.id = 6
    `);

    assert.equal(terms.length, 1);

    const t = terms[0];

    assert.equal(String(t.author_id), '14');
    assert.equal(String(t.reviewer_id), '16');
    assert.equal(String(t.journal_id), '7');
    assert.equal(String(t.agreement_id), '13');
    assert.equal(t.contract_status, 'active');
    assert.equal(Number(t.escrow_locked), 1);

    for (const amount of [
        t.reviewer_paid_eth,
        t.journal_paid_eth,
        t.ar_paid_eth
    ]) {
        assert.equal(ethToWei(amount), 0n);
    }

    const [settings] = await db.execute(`
        SELECT setting_name, setting_value
        FROM admin_settings
        WHERE setting_name IN (
            'ar_fee_eth',
            'ar_fee_wallet'
        )
    `);

    assert.equal(settings.length, 2);

    const config = Object.fromEntries(
        settings.map(row => [
            row.setting_name,
            row.setting_value
        ])
    );

    const amounts = calculateSettlement({
        contractEth: t.agreed_eth,
        arFeeEth: config.ar_fee_eth,
        journalPercent: t.agreed_percent
    });

    assert.equal(
        amounts.contractWei,
        ethToWei('0.07')
    );

    assert.equal(
        amounts.reviewerWei,
        ethToWei('0.06028')
    );

    assert.equal(
        amounts.journalWei,
        ethToWei('0.00822')
    );

    assert.equal(
        amounts.arWei,
        ethToWei('0.0015')
    );

    console.log('PASS: Exact settlement terms verified');

    const input = {
        contractId: '6',
        reviewerJournalContractId: '13',
        authorId: '14',
        reviewerId: '16',
        journalId: '7',
        chainId,
        escrowAddress,
        authorWallet,
        reviewerWallet: getAddress(
            t.reviewer_wallet
        ),
        journalWallet: getAddress(
            t.journal_wallet
        ),
        arWallet: getAddress(
            config.ar_fee_wallet
        ),
        termsSource: 'verified_legacy_contract',
        contractEth: t.agreed_eth,
        arFeeEth: config.ar_fee_eth,
        journalPercent: t.agreed_percent
    };

    console.log('Settlement recipients:', {
        reviewer: input.reviewerWallet,
        journal: input.journalWallet,
        ar: input.arWallet
    });

    await repository.withTransaction(async conn => {
        const [existing] = await conn.execute(`
            SELECT id
            FROM settlement_obligations
            WHERE contract_id = 6
            FOR UPDATE
        `);

        if (existing.length === 0) {
            await repository.insertObligation(
                conn, input
            );

            console.log(
                'PASS: Settlement obligation created'
            );
        } else {
            assert.equal(existing.length, 1);

            console.log(
                'Existing obligation retained:',
                existing[0].id
            );
        }
    });

    const authorization = await executeSettlementStep({
        repository,
        contractId: '6',
        financial: null
    });

    console.log(
        'Settlement authorization:',
        authorization
    );

    const state = await repository.withTransaction(
        conn => repository.getObligationByContract(
            conn, '6'
        )
    );

    assert.ok(state.obligation);
    assert.equal(state.payments.length, 3);

    const expected = {
        reviewer: {
            wallet: input.reviewerWallet,
            amount: amounts.reviewerWei
        },
        journal: {
            wallet: input.journalWallet,
            amount: amounts.journalWei
        },
        ar: {
            wallet: input.arWallet,
            amount: amounts.arWei
        }
    };

    for (const payment of state.payments) {
        const due = expected[payment.recipient_role];

        assert.ok(due);

        assert.equal(
            getAddress(payment.recipient_wallet),
            due.wallet
        );

        assert.equal(
            BigInt(payment.amount_wei),
            due.amount
        );
    }

    console.log('Obligation:', state.obligation);

    console.table(
        state.payments.map(payment => ({
            id: payment.id,
            recipient: payment.recipient_role,
            amountWei: payment.amount_wei,
            wallet: payment.recipient_wallet,
            status: payment.status
        }))
    );

    console.log(
        'ALL SETTLEMENT PREPARATION CHECKS PASSED'
    );

} finally {
    await db.end();
    provider.destroy();
}
