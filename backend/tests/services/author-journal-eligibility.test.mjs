import test from 'node:test';
import assert from 'node:assert/strict';

import {
    manuscriptClassification,
    eligibleJournalRelationships,
    loadEligibleJournalRelationships
} from '../../lib/services/author-journal-eligibility.js';

const manuscript = {
    class_code: '500',
    division_code: '520',
    section_code: '523'
};

function relationship(id, journalId, classification, pct = '12.00') {
    return {
        relationship_id: id,
        journal_id: journalId,
        contract_status: 'active',
        agreed_percent: pct,
        categories_json: JSON.stringify(classification)
    };
}

const economics = relationship(13, 7, {
    class_code: '300',
    division_code: '330',
    section_codes: []
});

const astronomy = relationship(14, 7, {
    class_code: '500',
    division_code: '520',
    section_codes: []
}, '10.00');

const restricted = relationship(15, 8, {
    class_code: '500',
    division_code: '520',
    section_codes: ['523']
});

test('manuscript classification preserves exact section', () => {
    assert.deepEqual(
        manuscriptClassification(manuscript),
        {
            class_code: '500',
            division_code: '520',
            section_codes: ['523']
        }
    );
});

test('economics contract cannot authorize astronomy', () => {
    assert.deepEqual(
        eligibleJournalRelationships(
            [economics], manuscript
        ),
        []
    );
});

test('correct relationship selected within same journal', () => {
    const result = eligibleJournalRelationships(
        [economics, astronomy], manuscript
    );

    assert.equal(result.length, 1);
    assert.equal(result[0].relationship_id, 14);
    assert.equal(result[0].agreed_percent, '10.00');
});

test('multiple eligible journals remain available', () => {
    assert.equal(
        eligibleJournalRelationships(
            [economics, astronomy, restricted],
            manuscript
        ).length,
        2
    );
});

test('terminated relationship excluded', () => {
    assert.deepEqual(
        eligibleJournalRelationships(
            [{
                ...astronomy,
                contract_status: 'terminated'
            }],
            manuscript
        ),
        []
    );
});

test('different manuscript section excluded', () => {
    assert.deepEqual(
        eligibleJournalRelationships(
            [restricted],
            { ...manuscript, section_code: '521' }
        ),
        []
    );
});

test('whole division requires unrestricted contract', () => {
    assert.deepEqual(
        eligibleJournalRelationships(
            [restricted],
            { ...manuscript, section_code: null }
        ),
        []
    );
});

test('ambiguous relationship fails closed', () => {
    assert.throws(
        () => eligibleJournalRelationships(
            [astronomy, {
                ...astronomy,
                relationship_id: 99
            }],
            manuscript
        ),
        /journal_classification_ambiguous/
    );
});

test('invalid stored classification fails closed', () => {
    assert.throws(
        () => eligibleJournalRelationships(
            [{
                ...astronomy,
                categories_json: null
            }],
            manuscript
        )
    );
});

test('missing manuscript classification rejected', () => {
    assert.throws(
        () => manuscriptClassification({
            ...manuscript,
            division_code: null
        })
    );
});

test('loader uses actual manuscript and selected journals', async () => {
    const q = async (sql, params) => {
        assert.deepEqual(params, [14, 12, 16]);
        assert.match(sql, /JOIN submissions s/);
        assert.match(sql, /s.author_id = ajs.author_id/);
        assert.match(sql, /ajs.journal_id3/);
        assert.match(sql, /j.status = 'active'/);

        return [
            { ...economics, ...manuscript },
            { ...astronomy, ...manuscript }
        ];
    };

    const rows = await loadEligibleJournalRelationships(
        q, 16, 14, 12
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].relationship_id, 14);
});

test('loader supports transactional locking', async () => {
    const q = async (sql) => {
        assert.match(sql, /FOR UPDATE/);
        return [];
    };

    assert.deepEqual(
        await loadEligibleJournalRelationships(
            q, 16, 14, 12, { lock: true }
        ),
        []
    );
});
