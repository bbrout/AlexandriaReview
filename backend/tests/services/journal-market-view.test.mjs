import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildJournalMarketView
} from '../../lib/services/journal-market-view.js';

const astronomy = {
    class_code: '500',
    division_code: '520'
};

const economics = {
    class_code: '300',
    division_code: '330'
};

const actor = {
    journal_id: 7,
    percent_to_journal: '12.00',
    ...astronomy
};

function bid(id, pct, subject = astronomy) {
    return {
        reviewer_id: id,
        percent_to_journal: pct,
        ...subject
    };
}

function ask(id, pct, subject = astronomy) {
    return {
        journal_id: id,
        percent_to_journal: pct,
        ...subject
    };
}

function relationship(
    reviewerId,
    journalId,
    subject = astronomy,
    status = 'active',
    sections = []
) {
    return {
        reviewer_id: reviewerId,
        journal_id: journalId,
        status,
        released_at: null,
        classification_json: JSON.stringify({
            ...subject,
            section_codes: sections
        })
    };
}

function view(overrides = {}) {
    return buildJournalMarketView({
        journal: actor,
        actorAsk: actor,
        bids: [bid(16, 10)],
        asks: [actor],
        relationships: [],
        ...overrides
    });
}

test('leading journal need not cross reviewer bid', () => {
    const result = view();

    assert.equal(result.actorAskPct, 12);
    assert.equal(result.lowestAskPct, 12);
    assert.equal(result.highestBidPct, 10);
    assert.equal(result.actorInTheMoney, true);
});

test('lower compatible competing ask leads', () => {
    const result = view({
        asks: [actor, ask(8, 9)]
    });

    assert.equal(result.lowestAskPct, 9);
    assert.equal(result.actorInTheMoney, false);
});

test('equal leading asks are both in the money', () => {
    const result = view({
        asks: [actor, ask(8, 12)]
    });

    assert.equal(result.actorInTheMoney, true);
});

test('unrelated economics ask is excluded', () => {
    const result = view({
        asks: [actor, ask(8, 2, economics)]
    });

    assert.equal(result.lowestAskPct, 12);
});

test('unrelated economics bid is excluded', () => {
    const result = view({
        bids: [
            bid(16, 10),
            bid(17, 30, economics)
        ]
    });

    assert.equal(result.highestBidPct, 10);
});

test('existing economics contract permits astronomy bid', () => {
    const result = view({
        relationships: [
            relationship(16, 7, economics)
        ]
    });

    assert.equal(result.highestBidPct, 10);
});

test('existing astronomy contract excludes reviewer bid', () => {
    const result = view({
        relationships: [
            relationship(16, 7)
        ]
    });

    assert.equal(result.highestBidPct, null);
});

test('pair-wide blacklist excludes every classification', () => {
    const result = view({
        relationships: [
            relationship(
                16, 7, economics, 'blacklisted'
            )
        ]
    });

    assert.equal(result.highestBidPct, null);
});

test('outstanding proposal reserves classification', () => {
    const result = view({
        relationships: [
            relationship(
                16, 7, astronomy, 'pending'
            )
        ]
    });

    assert.equal(result.highestBidPct, null);
});

test('blocked competing journal does not lead market', () => {
    const result = view({
        asks: [actor, ask(8, 3)],
        relationships: [
            relationship(16, 8)
        ]
    });

    assert.equal(result.lowestAskPct, 12);
});

test('another eligible reviewer can restore competition', () => {
    const result = view({
        asks: [actor, ask(8, 3)],
        bids: [bid(16, 10), bid(17, 8)],
        relationships: [
            relationship(16, 8)
        ]
    });

    assert.equal(result.lowestAskPct, 3);
});

test('unrestricted ARJ sees eligible astronomy bid', () => {
    const unrestricted = {
        journal_id: 7,
        class_code: '',
        division_code: '',
        percent_to_journal: 12
    };

    const result = view({
        journal: unrestricted,
        actorAsk: unrestricted,
        asks: [unrestricted],
        relationships: [
            relationship(16, 7, economics)
        ]
    });

    assert.equal(result.highestBidPct, 10);
});

test('journal outside market sees indicative prices', () => {
    const result = view({
        actorAsk: null,
        asks: [ask(8, 11)]
    });

    assert.equal(result.actorInMarket, false);
    assert.equal(result.actorAskPct, null);
    assert.equal(result.lowestAskPct, 11);
    assert.equal(result.highestBidPct, 10);
    assert.equal(result.actorInTheMoney, false);
});

test('empty market returns null prices', () => {
    const result = view({
        actorAsk: null,
        asks: [],
        bids: []
    });

    assert.equal(result.lowestAskPct, null);
    assert.equal(result.highestBidPct, null);
});

test('zero commission is a valid price', () => {
    const zero = ask(7, 0);

    const result = view({
        journal: zero,
        actorAsk: zero,
        asks: [zero],
        bids: [bid(16, 0)]
    });

    assert.equal(result.lowestAskPct, 0);
    assert.equal(result.highestBidPct, 0);
    assert.equal(result.actorInTheMoney, true);
});

test('invalid bid prices are excluded', () => {
    const result = view({
        bids: [
            bid(16, null),
            bid(17, 101),
            bid(18, -1),
            bid(19, 8)
        ]
    });

    assert.equal(result.highestBidPct, 8);
});

test('without bids compatible asks remain indicative', () => {
    const result = view({
        bids: [],
        asks: [actor, ask(8, 9)]
    });

    assert.equal(result.lowestAskPct, 9);
    assert.equal(result.highestBidPct, null);
    assert.equal(result.actorInTheMoney, false);
});
