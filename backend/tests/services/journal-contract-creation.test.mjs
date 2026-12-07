import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ensureContractFromBlacklist as create
} from '../../lib/reviewerJournalContracts.js';

const classification = {
    class_code: '500',
    division_code: '520',
    section_codes: ['523']
};

const proposal = {
    reviewer_id: '16',
    journal_id: '7',
    agreed_percent: '15.00',
    classification_json: JSON.stringify(classification)
};

const contract = {
    id: '14',
    reviewer_id: '16',
    journal_id: '7',
    agreed_percent: '15.00',
    contract_status: 'active',
    categories_json: JSON.stringify(classification)
};

function fixture({
    proposals = [proposal],
    contracts = [],
    affectedRows = 1
} = {}) {
    const calls = [];

    const conn = {
        async query(sql, params) {
            calls.push({ sql, params });

            if (sql.includes(
                'FROM reviewer_journal_blacklist'
            )) {
                return [proposals];
            }

            if (sql.includes(
                'FROM reviewer_journal_contracts'
            )) {
                return [contracts];
            }

            if (sql.includes(
                'INSERT INTO reviewer_journal_contracts'
            )) {
                return [{
                    affectedRows,
                    insertId: 14
                }];
            }

            throw new Error('Unexpected SQL');
        }
    };

    return { conn, calls };
}

test('creates contract using frozen proposal terms', async () => {
    const { conn, calls } = fixture();

    assert.equal(await create(conn, 59), 14);

    const insert = calls[2];

    assert.equal(insert.params[0], '16');
    assert.equal(insert.params[1], '7');
    assert.equal(insert.params[2], '15.00');
    assert.equal(insert.params[4], 59);

    assert.deepEqual(
        JSON.parse(insert.params[3]),
        {
            ...classification,
            source: 'matched_market_proposal'
        }
    );

    assert.equal(calls.length, 3);
});

test('never reads latest market terms', async () => {
    const { conn, calls } = fixture();

    await create(conn, 59);

    assert.equal(
        calls.some(c =>
            /reviewer_terms|journal_terms/.test(c.sql)
        ),
        false
    );
});

test('existing matching contract is recovered', async () => {
    const { conn, calls } = fixture({
        contracts: [contract]
    });

    assert.equal(await create(conn, 59), '14');
    assert.equal(calls.length, 2);
});

test('missing proposal is rejected', async () => {
    const { conn } = fixture({ proposals: [] });

    await assert.rejects(
        create(conn, 59),
        /active_journal_proposal_not_found/
    );
});

test('missing classification is rejected', async () => {
    const { conn } = fixture({
        proposals: [{
            ...proposal,
            classification_json: null
        }]
    });

    await assert.rejects(create(conn, 59));
});

for (const [field, value] of [
    ['reviewer_id', '99'],
    ['journal_id', '99'],
    ['agreed_percent', '12.00'],
    ['contract_status', 'terminated'],
    ['categories_json', JSON.stringify({
        ...classification,
        section_codes: ['521']
    })]
]) {
    test(`existing ${field} mismatch rejected`, async () => {
        const { conn } = fixture({
            contracts: [{
                ...contract,
                [field]: value
            }]
        });

        await assert.rejects(
            create(conn, 59),
            /journal_contract_identity_mismatch/
        );
    });
}

test('failed insert is rejected', async () => {
    const { conn } = fixture({ affectedRows: 0 });

    await assert.rejects(
        create(conn, 59),
        /journal_contract_creation_failed/
    );
});

test('proposal and contract rows are locked', async () => {
    const { conn, calls } = fixture();

    await create(conn, 59);

    assert.match(calls[0].sql, /FOR UPDATE/);
    assert.match(calls[1].sql, /FOR UPDATE/);
});
