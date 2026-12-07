import mysql from 'mysql2';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    runAuthorReviewerMarketMaker
} from '../../lib/authorReviewerMarketCore.js';

import {
    createContractActivationService
} from '../../lib/services/contract-activation.js';

const config = JSON.parse(
    readFileSync(process.env.AR_TEST_CONFIG, 'utf8')
);

assert.equal(config.database,'ar_market_regression');
assert.equal(config.socketPath,'/run/mysqld/mysqld.sock');
assert.equal(config.user,'ar_market_test');

const db = mysql.createPool(config);
const pool = db.promise();

const authorId = 900001;
const reviewerId = 900001;
const journalId = 900001;
const submissionId = 900001;

let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:',message);
}

async function rows(sql,params = []) {
    const [result] = await pool.query(sql,params);
    return result;
}

async function count(table) {
    const [row] = await rows(
        `SELECT COUNT(*) AS total FROM ${table}`
    );
    return Number(row.total);
}

async function reset() {
    for (const table of [
        'settlement_transaction_attempts',
        'settlement_payments',
        'settlement_obligations',
        'author_escrow_transactions',
        'author_reviewer_contracts',
        'author_reviewer_blacklist',
        'author_reviewer_bids',
        'reviewer_author_asks',
        'author_journal_selections',
        'reviewer_journal_contracts',
        'reviewer_journal_blacklist'
    ]) {
        await rows(`DELETE FROM ${table}`);
    }
}

async function relationship(
    classCode,divisionCode,percent
) {
    const classification = JSON.stringify({
        class_code:classCode,
        division_code:divisionCode,
        section_codes:[]
    });

    const proposal = await rows(`
        INSERT INTO reviewer_journal_blacklist
        (reviewer_id,journal_id,status,
         agreed_percent,classification_json)
        VALUES (?,?,'active',?,?)
    `,[
        reviewerId,journalId,percent,classification
    ]);

    const contract = await rows(`
        INSERT INTO reviewer_journal_contracts
        (reviewer_id,journal_id,agreed_percent,
         categories_json,contract_status,
         created_from_blacklist_id)
        VALUES (?,?,?,?,'active',?)
    `,[
        reviewerId,journalId,percent,
        classification,proposal.insertId
    ]);

    return String(contract.insertId);
}

async function match() {
    return runAuthorReviewerMarketMaker(db,{});
}

async function proposal() {
    const result = await rows(`
        SELECT *
        FROM author_reviewer_blacklist
        WHERE author_id = ?
          AND reviewer_id = ?
          AND submission_id = ?
    `,[authorId,reviewerId,submissionId]);

    assert.equal(result.length,1);
    return result[0];
}

const activation = createContractActivationService({
    db,
    loadFinancialTerms:async () => ({
        chainId:'11155111',
        escrowAddress:
            '0x0000000000000000000000000000000000000401',
        reviewerWallet:
            '0x0000000000000000000000000000000000000201',
        journalWallet:
            '0x0000000000000000000000000000000000000101',
        arWallet:
            '0x0000000000000000000000000000000000000402',
        arFeeEth:'0.0015'
    })
});

try {
    const [identity] = await rows(`
        SELECT DATABASE() AS db,
               CURRENT_USER() AS account
    `);

    assert.equal(identity.db,'ar_market_regression');
    assert.equal(identity.account,'ar_market_test@localhost');

    await reset();

    // 1. Author selects journal A.

    await rows(`
        INSERT INTO author_journal_selections
        (author_id,submission_id,journal_id1)
        VALUES (?,?,?)
    `,[authorId,submissionId,journalId]);

    await relationship('300','330','12.00');

    await rows(`
        INSERT INTO author_reviewer_bids
        (author_id,submission_id,bid_eth,
         class_code,division_code,section_code,
         journal_id1)
        VALUES (?,?,'0.10000000','500','520','523',?)
    `,[authorId,submissionId,journalId]);

    await rows(`
        INSERT INTO reviewer_author_asks
        (reviewer_id,starting_ask_eth,
         turnaround_days,max_revisions,
         class_code,division_code)
        VALUES (?,'0.07000000',14,3,'500','520')
    `,[reviewerId]);

    await match();

    assert.equal(await count('author_reviewer_blacklist'),0);
    assert.equal(await count('author_reviewer_bids'),1);
    assert.equal(await count('reviewer_author_asks'),1);

    pass('Economics relationship cannot authorize astronomy');

    // 2. Add exact eligible astronomy relationship.

    const astronomyId = await relationship(
        '500','520','15.00'
    );

    // 3. Concurrent matching.

    await Promise.all([
        match(),match(),match()
    ]);

    assert.equal(await count('author_reviewer_blacklist'),1);
    assert.equal(await count('author_reviewer_bids'),0);
    assert.equal(await count('reviewer_author_asks'),0);

    pass('Concurrent matching consumes orders exactly once');

    const pending = await proposal();

    assert.equal(pending.status,'pending');
    assert.equal(pending.agreed_eth,'0.07000000');

    const snapshot = JSON.parse(
        pending.proposal_snapshot_json
    );

    assert.equal(snapshot.turnaround_days,14);
    assert.equal(snapshot.max_revisions,3);
    assert.equal(snapshot.journals.length,1);

    assert.equal(
        snapshot.journals[0].relationship_id,
        astronomyId
    );

    assert.equal(
        snapshot.journals[0].agreed_percent,
        '15.00'
    );

    pass('Exact negotiated price and relationship frozen');

    // 4. Simulate completed first acceptance.
    // The HTTP handler is tested separately.

    await rows(`
        UPDATE author_reviewer_blacklist
        SET status = 'A_accepted',
            selected_journal_id = ?,
            author_accept_token = NULL,
            author_reject_token = NULL
        WHERE id = ?
    `,[journalId,pending.id]);

    const request = {
        blacklistId:pending.id,
        acceptingParty:'reviewer',
        token:pending.reviewer_accept_token
    };

    // 5. No funding: activation must roll back.

    await assert.rejects(
        activation.activate(request),
        /insufficient_author_available_escrow/
    );

    assert.equal(await count('author_reviewer_contracts'),0);
    assert.equal(await count('settlement_obligations'),0);
    assert.equal(await count('author_escrow_transactions'),0);
    assert.equal((await proposal()).status,'A_accepted');

    pass('Insufficient funding leaves proposal and ledger intact');

    // 6. Supply synthetic escrow.

    await rows(`
        INSERT INTO author_escrow_transactions
        (author_id,created_by,transaction_type,
         credit_eth,running_balance_eth,
         running_locked_eth,running_available_eth)
        VALUES (?,'test','deposit',
                '0.10000000','0.10000000',
                '0','0.10000000')
    `,[authorId]);

    // 7. Change negotiated commission after matching.

    await rows(`
        UPDATE reviewer_journal_contracts
        SET agreed_percent = '20.00'
        WHERE id = ?
    `,[astronomyId]);

    await assert.rejects(
        activation.activate(request),
        /snapshot_commission_changed/
    );

    assert.equal(await count('author_reviewer_contracts'),0);
    assert.equal(await count('settlement_obligations'),0);
    assert.equal(await count('author_escrow_transactions'),1);

    pass('Changed commission prevents financial activation');

    await rows(`
        UPDATE reviewer_journal_contracts
        SET agreed_percent = '15.00'
        WHERE id = ?
    `,[astronomyId]);

    // 8. Concurrent activation attempts.

    const outcomes = await Promise.allSettled([
        activation.activate(request),
        activation.activate(request)
    ]);

    const successes = outcomes.filter(
        result => result.status === 'fulfilled'
    );

    if (successes.length !== 1) {
        console.error(
            outcomes.map(result =>
                result.status === 'rejected'
                    ? result.reason.message
                    : result.status
            )
        );
    }

    assert.equal(successes.length,1);
    assert.equal(await count('author_reviewer_contracts'),1);
    assert.equal(await count('settlement_obligations'),1);
    assert.equal(await count('author_escrow_transactions'),2);

    pass('Concurrent activation creates one financial obligation');

    const [contract] = await rows(`
        SELECT *
        FROM author_reviewer_contracts
    `);

    assert.equal(contract.contract_status,'active');
    assert.equal(contract.agreed_eth,'0.07000000');
    assert.equal(Number(contract.turnaround_days),14);
    assert.equal(Number(contract.max_revisions),3);

    const [obligation] = await rows(`
        SELECT *
        FROM settlement_obligations
    `);

    assert.equal(
        String(obligation.reviewer_journal_contract_id),
        astronomyId
    );

    pass('Activated contract preserves negotiated terms');

    // 9. Verify exact financial reservation.

    const [ledger] = await rows(`
        SELECT *
        FROM author_escrow_transactions
        ORDER BY id DESC
        LIMIT 1
    `);

    assert.equal(
        ledger.running_balance_eth,
        '0.100000000000000000'
    );

    assert.equal(
        ledger.running_locked_eth,
        '0.070000000000000000'
    );

    assert.equal(
        ledger.running_available_eth,
        '0.030000000000000000'
    );

    assert.equal((await proposal()).status,'active');

    pass('Exact escrow reservation and active proposal verified');

    console.log('\nAUTHOR DATABASE TESTS PASSED:',passed);

} finally {
    try {
        await reset();
    } finally {
        await pool.end();
    }
}
