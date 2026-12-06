import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

import {
    JsonRpcProvider,
    Wallet,
    Contract,
    getAddress,
    formatEther
} from 'ethers';

import {
    setTimeout as sleep
} from 'node:timers/promises';

import {
    createSettlementRepository
} from '../../lib/settlement/repository.js';

import {
    createPublicationRepository
} from '../../lib/publication/repository.js';

import {
    executeSettlementStep
} from '../../lib/settlement/executor.js';

import {
    verifyBlockchainEnvironment
} from '../../lib/settlement/blockchain.js';

import {
    ethToWei
} from '../../lib/settlement/amounts.js';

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
    connectionLimit: 3,
    supportBigNumbers: true,
    bigNumberStrings: true
});

const repository = createSettlementRepository(db);
const publicationRepository =
    createPublicationRepository(db);

const provider = new JsonRpcProvider(
    process.env.RPC_URL
);

const signer = new Wallet(
    process.env.DEPLOYER_PRIVATE_KEY,
    provider
);

const chainId = '11155111';

const escrowAddress = getAddress(
    process.env.ESCROW_CONTRACT_ADDRESS ||
    process.env.VITE_ESCROW_CONTRACT_ADDRESS
);

const expectedBytecodeHash =
    '0x3657f10ce3dc37387731fc9cef576f764d0d63965cc40332b96ba2f8f27905f3';

const gasPolicy = Object.freeze({
    maximumGasLimit: '150000',
    maximumFeePerGasWei: '10000000000',
    maximumPriorityFeePerGasWei: '3000000000',
    maximumGasCostWei: '1000000000000000',
    gasBufferBasisPoints: 2500
});

const expectedPayments = {
    reviewer: {
        id: '16',
        wallet:
            '0x1ec4615289f74c8e0abac468e466ae32022e6b5c',
        wei: '60280000000000000'
    },
    journal: {
        id: '17',
        wallet:
            '0x1672f0e12681ba208afecad1964236b1d153440d',
        wei: '8220000000000000'
    },
    ar: {
        id: '18',
        wallet:
            '0xa962e09f4144216ae52bcb5c019df1df2e106b52',
        wei: '1500000000000000'
    }
};

async function getState() {
    return repository.withTransaction(
        conn => repository.getObligationByContract(
            conn, '6'
        )
    );
}

async function reportState() {
    const state = await getState();

    console.log(
        'Obligation status:',
        state.obligation.status
    );

    console.table(
        state.payments.map(p => ({
            id: p.id,
            role: p.recipient_role,
            amountETH: formatEther(
                BigInt(p.amount_wei)
            ),
            status: p.status,
            ledgerId: p.ledger_transaction_id
        }))
    );

    return state;
}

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

    console.log(
        'PASS: Blockchain environment verified'
    );

    const initial = await getState();

    assert.equal(initial.obligation.id, '6');
    assert.equal(initial.obligation.contract_id, '6');
    assert.equal(initial.obligation.chain_id, chainId);
    assert.equal(
        initial.obligation.contract_wei,
        '70000000000000000'
    );

    assert.equal(
        initial.obligation.escrow_address,
        escrowAddress.toLowerCase()
    );

    assert.ok([
        'ready',
        'settling',
        'settled'
    ].includes(initial.obligation.status));

    assert.equal(initial.payments.length, 3);

    const roles = new Set();

    for (const payment of initial.payments) {
        const expected =
            expectedPayments[payment.recipient_role];

        assert.ok(expected);
        assert.ok(!roles.has(payment.recipient_role));
        roles.add(payment.recipient_role);

        assert.equal(payment.id, expected.id);
        assert.equal(
            payment.recipient_wallet.toLowerCase(),
            expected.wallet
        );
        assert.equal(
            payment.amount_wei,
            expected.wei
        );
    }

    const [jobs] = await db.execute(`
        SELECT status, milestone
        FROM publication_jobs
        WHERE id = 2
          AND contract_id = 6
    `);

    assert.equal(jobs.length, 1);
    assert.ok(
        (
            jobs[0].status === 'published' &&
            jobs[0].milestone === 'publication_verified'
        ) || (
            jobs[0].status === 'settled' &&
            jobs[0].milestone === 'settlement_completed'
        )
    );

    assert.ok([
        'publication_verified',
        'settlement_completed'
    ].includes(jobs[0].milestone));

    const [ledger] = await db.execute(`
        SELECT
            running_balance_eth,
            running_locked_eth,
            running_available_eth
        FROM author_escrow_transactions
        WHERE author_id = 14
        ORDER BY id DESC
        LIMIT 1
    `);

    assert.equal(ledger.length, 1);

    const balance = ethToWei(
        ledger[0].running_balance_eth
    );

    const locked = ethToWei(
        ledger[0].running_locked_eth
    );

    const available = ethToWei(
        ledger[0].running_available_eth
    );

    assert.equal(balance - locked, available);
    assert.equal(available, ethToWei('0.004'));

    const escrow = new Contract(
        escrowAddress,
        [
            'function balanceOf(address) view returns (uint256)'
        ],
        provider
    );

    if (initial.obligation.status === 'ready') {
        assert.equal(balance, ethToWei('0.074'));
        assert.equal(locked, ethToWei('0.07'));

        assert.equal(
            await escrow.balanceOf(
                initial.obligation.author_wallet
            ),
            balance
        );

        assert.ok(
            BigInt(environment.signerBalanceWei) >=
            3n * BigInt(gasPolicy.maximumGasCostWei)
        );

        assert.equal(
            await provider.getTransactionCount(
                signer.address, 'latest'
            ),
            await provider.getTransactionCount(
                signer.address, 'pending'
            )
        );
    }

    console.log(
        'PASS: Publication, recipients, amounts and ledger verified'
    );

    const financial = {
        provider,
        signer,
        signerAddress: signer.address,
        chainId,
        leaseSeconds: 300,
        enableSigning: true,
        enableBroadcast: true,
        enableReceiptVerification: true,
        enableLedgerCompletion: true,
        enableCompletionRecovery: true,
        enableLeaseRelinquishment: true,
        expectedBytecodeHash,
        gasPolicy,
        gasBudgetWei: gasPolicy.maximumGasCostWei
    };

    let settled = false;

    for (let step = 1; step <= 240; step++) {
        const result = await executeSettlementStep({
            repository,
            contractId: '6',
            financial
        });

        console.log(
            new Date().toISOString(),
            'STEP', step,
            JSON.stringify(result)
        );

        if (result.action === 'settled') {
            settled = true;
            break;
        }

        if (result.action === 'progress') {
            if (
                result.reason ===
                    'executor_payment_completed' ||
                result.reason ===
                    'executor_payment_completion_recovered'
            ) {
                await reportState();
            }

            await sleep(3000);
            continue;
        }

        if (result.action === 'wait') {
            await sleep(15000);
            continue;
        }

        if (result.action === 'retry') {
            console.log(
                'Recovery required; durable transaction retained.'
            );

            await sleep(15000);
            continue;
        }

        throw new Error(
            'Settlement stopped: ' +
            result.action + ': ' +
            result.reason
        );
    }

    if (!settled) {
        throw new Error(
            'Settlement polling limit reached. ' +
            'Durable state retained for restart.'
        );
    }

    const final = await reportState();

    assert.equal(final.obligation.status, 'settled');

    for (const payment of final.payments) {
        assert.equal(payment.status, 'paid');
        assert.ok(payment.ledger_transaction_id);
    }

    console.log('PASS: All three payments finalized');

    const completion =
        await publicationRepository.recordSettlementCompletion(
            6
        );

    console.log(
        'Publication settlement completion:',
        completion
    );

    const [contracts] = await db.execute(`
        SELECT
            contract_status,
            settlement_status,
            escrow_locked,
            reviewer_paid_eth,
            journal_paid_eth,
            ar_paid_eth,
            fulfilled_at
        FROM author_reviewer_contracts
        WHERE id = 6
    `);

    assert.equal(contracts.length, 1);

    const c = contracts[0];

    assert.equal(c.contract_status, 'fulfilled');
    assert.equal(c.settlement_status, 'complete');
    assert.equal(Number(c.escrow_locked), 0);
    assert.ok(c.fulfilled_at);

    assert.equal(
        ethToWei(c.reviewer_paid_eth),
        60280000000000000n
    );

    assert.equal(
        ethToWei(c.journal_paid_eth),
        8220000000000000n
    );

    assert.equal(
        ethToWei(c.ar_paid_eth),
        1500000000000000n
    );

    console.table(contracts);

    const [transactions] = await db.execute(`
        SELECT
            id,
            transaction_type,
            debit_eth,
            gas_eth,
            lock_delta_eth,
            running_balance_eth,
            running_locked_eth,
            running_available_eth,
            tx_hash
        FROM author_escrow_transactions
        WHERE author_id = 14
          AND source_table = 'author_reviewer_contracts'
          AND source_id = 6
          AND transaction_type IN (
              'reviewer_payment',
              'journal_payment',
              'ar_payment'
          )
        ORDER BY id
    `);

    assert.equal(transactions.length, 3);

    console.table(transactions);

    const totalDebit = transactions.reduce(
        (sum, row) => sum + ethToWei(row.debit_eth),
        0n
    );

    assert.equal(totalDebit, ethToWei('0.07'));

    const [closingLedger] = await db.execute(`
        SELECT
            running_balance_eth,
            running_locked_eth,
            running_available_eth
        FROM author_escrow_transactions
        WHERE author_id = 14
        ORDER BY id DESC
        LIMIT 1
    `);

    assert.equal(
        ethToWei(closingLedger[0].running_balance_eth),
        ethToWei('0.004')
    );

    assert.equal(
        ethToWei(closingLedger[0].running_locked_eth),
        0n
    );

    assert.equal(
        ethToWei(closingLedger[0].running_available_eth),
        ethToWei('0.004')
    );

    const closingChainBalance =
        await escrow.balanceOf(
            final.obligation.author_wallet
        );

    assert.equal(
        closingChainBalance,
        ethToWei('0.004')
    );

    console.log(
        'PASS: Closing blockchain and ledger balances agree'
    );

    const [publication] = await db.execute(`
        SELECT
            id,
            status,
            milestone,
            remote_publication_url
        FROM publication_jobs
        WHERE id = 2
    `);

    assert.equal(
        publication[0].milestone,
        'settlement_completed'
    );

    console.table(publication);

    console.log(
        'ALL FINANCIAL SETTLEMENT CHECKS PASSED'
    );

} catch (error) {
    console.error('SETTLEMENT INTERRUPTED:', {
        code: error.code || null,
        message: error.message
    });

    process.exitCode = 1;

} finally {
    try {
        await reportState();
    } finally {
        await db.end();
        provider.destroy();
    }
}
