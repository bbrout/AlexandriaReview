import test from 'node:test';
import assert from 'node:assert/strict';

import {
    evaluateJournalMarketPair as evaluate,
    buildReviewerMarketView as view
} from '../../lib/services/journal-market-eligibility.js';

const reviewer = {
    reviewer_id: 16,
    percent_to_journal: '14.00',
    class_code: '500',
    division_code: '520',
    section_code1: '523'
};

const journal = {
    journal_id: 7,
    percent_to_journal: '15.00',
    class_code: '',
    division_code: ''
};

function relationship({
    status = 'active',
    classCode = '500',
    division = '520',
    sections = ['523'],
    released = null,
    reviewerId = 16,
    journalId = 7
} = {}) {
    return {
        reviewer_id: reviewerId,
        journal_id: journalId,
        status,
        released_at: released,
        categories_json: JSON.stringify({
            class_code: classCode,
            division_code: division,
            section_codes: sections
        })
    };
}

test('new reviewer-journal pair is eligible', () => {
    assert.equal(evaluate(reviewer, journal).eligible, true);
});

test('unrestricted journal inherits reviewer classification', () => {
    assert.deepEqual(
        evaluate(reviewer, journal).classification,
        {
            class_code: '500',
            division_code: '520',
            section_codes: ['523']
        }
    );
});

test('existing economics contract permits astronomy', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship({
            classCode: '300',
            division: '330',
            sections: []
        })
    ]).eligible, true);
});

test('identical classification is excluded', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship()
    ]).reason, 'classification_overlap');
});

test('partial overlap is excluded', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship({ sections: ['521', '523'] })
    ]).eligible, false);
});

test('disjoint sections are permitted', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship({ sections: ['521', '522'] })
    ]).eligible, true);
});

test('whole division excludes individual section', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship({ sections: [] })
    ]).eligible, false);
});

test('released contract permits renegotiation', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship({ released: '2026-11-02' })
    ]).eligible, true);
});

test('blacklisting applies across classifications', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship({
            status: 'blacklisted',
            classCode: '300',
            division: '330'
        })
    ]).reason, 'blacklisted');
});

for (const status of [
    'pending', 'R_accepted', 'J_accepted'
]) {
    test(`${status} proposal reserves classification`, () => {
        assert.equal(evaluate(reviewer, journal, [
            relationship({ status })
        ]).eligible, false);
    });
}

test('another reviewer relationship is irrelevant', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship({ reviewerId: 99 })
    ]).eligible, true);
});

test('another journal relationship is irrelevant', () => {
    assert.equal(evaluate(reviewer, journal, [
        relationship({ journalId: 99 })
    ]).eligible, true);
});

test('missing relationship classification fails closed', () => {
    assert.equal(evaluate(reviewer, journal, [{
        ...relationship(),
        categories_json: null
    }]).eligible, false);
});

test('invalid relationship classification fails closed', () => {
    assert.equal(evaluate(reviewer, journal, [{
        ...relationship(),
        categories_json: '{}'
    }]).eligible, false);
});

test('incompatible journal is excluded', () => {
    assert.equal(evaluate(reviewer, {
        ...journal,
        class_code: '300',
        division_code: '330'
    }).eligible, false);
});

function market(overrides = {}) {
    return view({
        reviewer,
        actorBid: reviewer,
        bids: [reviewer],
        asks: [journal],
        relationships: [],
        ...overrides
    });
}

test('leading bid is in the money without crossing ask', () => {
    assert.deepEqual(market(), {
        actorInMarket: true,
        actorBidPct: 14,
        highestBidPct: 14,
        lowestAskPct: 15,
        actorInTheMoney: true
    });
});

test('higher compatible competitor leads market', () => {
    const result = market({
        bids: [
            reviewer,
            {
                ...reviewer,
                reviewer_id: 99,
                percent_to_journal: 14.5
            }
        ]
    });

    assert.equal(result.highestBidPct, 14.5);
    assert.equal(result.actorInTheMoney, false);
});

test('excluded competitor does not determine highest bid', () => {
    const result = market({
        bids: [
            reviewer,
            {
                ...reviewer,
                reviewer_id: 99,
                percent_to_journal: 20
            }
        ],
        relationships: [
            relationship({ reviewerId: 99 })
        ]
    });

    assert.equal(result.highestBidPct, 14);
    assert.equal(result.actorInTheMoney, true);
});

test('excluded journal does not determine lowest ask', () => {
    const result = market({
        asks: [
            journal,
            {
                ...journal,
                journal_id: 8,
                percent_to_journal: 17
            }
        ],
        relationships: [relationship()]
    });

    assert.equal(result.lowestAskPct, 17);
});

test('reviewer outside market sees relevant classification', () => {
    const result = market({
        actorBid: null,
        bids: [{
            ...reviewer,
            reviewer_id: 99,
            class_code: '300',
            division_code: '330',
            percent_to_journal: 99
        }]
    });

    assert.equal(result.actorInMarket, false);
    assert.equal(result.highestBidPct, null);
    assert.equal(result.lowestAskPct, 15);
    assert.equal(result.actorInTheMoney, false);
});

test('no journal asks preserves indicative bid competition', () => {
    const result = market({ asks: [] });

    assert.equal(result.lowestAskPct, null);
    assert.equal(result.highestBidPct, 14);
    assert.equal(result.actorInTheMoney, true);
});

test('zero percent is a valid market price', () => {
    const bid = {
        ...reviewer,
        percent_to_journal: 0
    };

    const result = market({
        actorBid: bid,
        bids: [bid],
        asks: [{
            ...journal,
            percent_to_journal: 0
        }]
    });

    assert.equal(result.highestBidPct, 0);
    assert.equal(result.lowestAskPct, 0);
    assert.equal(result.actorInTheMoney, true);
});

test('equal leading bids are both in the money', () => {
    const result = market({
        bids: [
            reviewer,
            { ...reviewer, reviewer_id: 99 }
        ]
    });

    assert.equal(result.actorInTheMoney, true);
});
