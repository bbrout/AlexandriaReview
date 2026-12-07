import mysql from 'mysql2';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    clearSegmentForCodes
} from '../../lib/marketCore.js';

import {
    decideJournalProposal
} from '../../lib/services/journal-proposal-decision.js';

const config = JSON.parse(
    readFileSync(process.env.AR_TEST_CONFIG, 'utf8')
);

assert.equal(config.database, 'ar_market_regression');
assert.equal(config.socketPath, '/run/mysqld/mysqld.sock');
assert.equal(config.user, 'ar_market_test');

const db = mysql.createPool(config);
const pool = db.promise();

const reviewerId = 900001;
const journalId = 900001;

let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:', message);
}

async function rows(sql, params = []) {
    const [result] = await pool.query(sql, params);
    return result;
}

async function count(table) {
    const [row] = await rows(
        `SELECT COUNT(*) AS total FROM ${table}`
    );
    return Number(row.total);
}

async function reset() {
    await rows('DELETE FROM reviewer_market_bids');
    await rows('DELETE FROM journal_market_asks');
    await rows('DELETE FROM reviewer_journal_contracts');
    await rows('DELETE FROM reviewer_journal_blacklist');
}

async function orders(
    classCode,
    divisionCode,
    section = null,
    bid = '15.00',
    ask = '12.00'
) {
    await rows(`
        INSERT INTO reviewer_market_bids
        (reviewer_id,percent_to_journal,
         class_code,division_code,section_code1)
        VALUES (?,?,?,?,?)
    `, [
        reviewerId,bid,classCode,divisionCode,section
    ]);

    await rows(`
        INSERT INTO journal_market_asks
        (journal_id,percent_to_journal,
         class_code,division_code,section_code1)
        VALUES (?,?,?,?,?)
    `, [
        journalId,ask,classCode,divisionCode,section
    ]);
}

async function match(classCode, divisionCode) {
    return clearSegmentForCodes(
        db,classCode,divisionCode,{}
    );
}

async function latestProposal() {
    const result = await rows(`
        SELECT *
        FROM reviewer_journal_blacklist
        WHERE reviewer_id = ?
          AND journal_id = ?
          AND released_at IS NULL
          AND status = 'pending'
        ORDER BY id DESC
        LIMIT 1
    `,[reviewerId,journalId]);

    assert.equal(result.length,1);
    return result[0];
}

async function decide(proposal,role,accepted = true) {
    return decideJournalProposal(pool,{
        proposalId: proposal.id,
        role,
        accepted,
        token: proposal[
            role + (accepted
                ? '_accept_token'
                : '_reject_token')
        ]
    });
}

async function activate(proposal) {
    await decide(proposal,'reviewer');
    await decide(proposal,'journal');
}

try {
    const [identity] = await rows(`
        SELECT DATABASE() AS db,
               CURRENT_USER() AS account
    `);

    assert.equal(identity.db,'ar_market_regression');
    assert.equal(identity.account,'ar_market_test@localhost');

    await reset();

    // 1. Noncrossing orders remain in the market.

    await orders('500','520',null,'10.00','15.00');
    await match('500','520');

    assert.equal(await count('reviewer_journal_blacklist'),0);
    assert.equal(await count('reviewer_market_bids'),1);
    assert.equal(await count('journal_market_asks'),1);

    pass('Noncrossing orders preserved');

    await reset();

    // 2. Concurrent market makers consume orders once.

    await orders('300','330');

    await Promise.all([
        match('300','330'),
        match('300','330'),
        match('300','330')
    ]);

    assert.equal(await count('reviewer_journal_blacklist'),1);
    assert.equal(await count('reviewer_market_bids'),0);
    assert.equal(await count('journal_market_asks'),0);

    pass('Concurrent matching creates exactly one proposal');

    const economics = await latestProposal();

    assert.equal(Number(economics.agreed_percent),12);

    const tokens = [
        economics.reviewer_accept_token,
        economics.reviewer_reject_token,
        economics.journal_accept_token,
        economics.journal_reject_token
    ];

    assert.ok(tokens.every(t => typeof t === 'string' && t.length));
    assert.equal(new Set(tokens).size,4);

    pass('Negotiated commission and four distinct tokens persisted');

    // 3. Concurrent first and second acceptance.

    const decisions = await Promise.allSettled([
        decide(economics,'reviewer'),
        decide(economics,'journal')
    ]);

    assert.ok(decisions.every(r => r.status === 'fulfilled'));

    assert.equal(await count('reviewer_journal_contracts'),1);

    const [economicContract] = await rows(`
        SELECT *
        FROM reviewer_journal_contracts
    `);

    assert.equal(economicContract.contract_status,'active');
    assert.equal(
        String(economicContract.created_from_blacklist_id),
        String(economics.id)
    );

    pass('Concurrent acceptance creates exactly one contract');

    // 4. Disjoint astronomy relationship is permitted.

    await orders('500','520');
    await match('500','520');

    const astronomy = await latestProposal();

    await activate(astronomy);

    assert.equal(await count('reviewer_journal_contracts'),2);

    pass('Economics and astronomy contracts coexist');

    // 5. Existing unrestricted astronomy excludes section 523.

    await orders('500','520','523');
    await match('500','520');

    assert.equal(await count('reviewer_journal_blacklist'),2);
    assert.equal(await count('reviewer_market_bids'),1);
    assert.equal(await count('journal_market_asks'),1);

    pass('Overlapping classification cannot match');

    await rows('DELETE FROM reviewer_market_bids');
    await rows('DELETE FROM journal_market_asks');

    // 6. Reject a new disjoint proposal.

    await orders('600','620');
    await match('600','620');

    const engineering = await latestProposal();

    await decide(engineering,'reviewer',false);

    const [rejected] = await rows(`
        SELECT *
        FROM reviewer_journal_blacklist
        WHERE id = ?
    `,[engineering.id]);

    assert.equal(rejected.status,'blacklisted');

    assert.ok([
        rejected.reviewer_accept_token,
        rejected.reviewer_reject_token,
        rejected.journal_accept_token,
        rejected.journal_reject_token
    ].every(t => t === null));

    assert.equal(await count('reviewer_journal_contracts'),2);

    pass('Rejection blacklists pair and preserves existing contracts');

    // 7. Blacklisting applies to every classification.

    await orders('100','150');
    await match('100','150');

    assert.equal(await count('reviewer_journal_blacklist'),3);
    assert.equal(await count('reviewer_market_bids'),1);
    assert.equal(await count('journal_market_asks'),1);

    pass('Pair-wide blacklist excludes unrelated classification');

    console.log('\nJOURNAL DATABASE TESTS PASSED:',passed);

} finally {
    await reset();
    await pool.end();
}
