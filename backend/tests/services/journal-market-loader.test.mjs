import test from 'node:test';
import assert from 'node:assert/strict';

import {
    loadJournalMarketView
} from '../../lib/marketCore.js';

function fixture(options = {}) {
    const queries = [];

    const subject = {
        class_code: '500',
        division_code: '520'
    };

    const ask = {
        journal_id: 7,
        percent_to_journal: '12.00',
        ...subject
    };

    const db = {
        async query(sql, params) {
            queries.push({ sql, params });

            if (sql.includes('FROM journal_market_asks')) {
                return [
                    options.noAsk ? [] : [ask]
                ];
            }

            if (sql.includes('FROM journal_terms')) {
                return [
                    options.noTerms ? [] : [subject]
                ];
            }

            if (sql.includes('FROM reviewer_market_bids')) {
                return [[{
                    reviewer_id: 16,
                    percent_to_journal: '10.00',
                    ...subject
                }]];
            }

            if (sql.includes('FROM reviewer_journal_blacklist')) {
                return [
                    options.relationships || []
                ];
            }

            throw new Error('Unexpected SQL: ' + sql);
        }
    };

    return { db, queries };
}

test('shared loader returns current journal ask', async () => {
    const f = fixture();

    const result = await loadJournalMarketView(
        f.db, '7'
    );

    assert.equal(result.actorInMarket, true);
    assert.equal(result.actorAskPct, 12);
    assert.equal(result.lowestAskPct, 12);
    assert.equal(result.highestBidPct, 10);
    assert.equal(result.actorInTheMoney, true);
});

test('loader uses latest terms outside market', async () => {
    const f = fixture({ noAsk: true });

    const result = await loadJournalMarketView(
        f.db, 7
    );

    assert.equal(result.actorInMarket, false);
    assert.equal(result.highestBidPct, 10);
    assert.equal(result.segmentClass, '500');
    assert.equal(result.segmentDiv, '520');

    const terms = f.queries.find(
        q => q.sql.includes('FROM journal_terms')
    );

    assert.match(
        terms.sql,
        /ORDER BY version DESC, id DESC/
    );
});

test('journal without terms returns empty market', async () => {
    const f = fixture({
        noAsk: true,
        noTerms: true
    });

    const result = await loadJournalMarketView(
        f.db, 7
    );

    assert.equal(result.highestBidPct, null);
    assert.equal(result.lowestAskPct, null);
    assert.equal(result.actorInTheMoney, false);
    assert.equal(f.queries.length, 2);
});

test('loader permits disjoint existing contract', async () => {
    const f = fixture({
        relationships: [{
            reviewer_id: 16,
            journal_id: 7,
            status: 'active',
            released_at: null,
            classification_json: JSON.stringify({
                class_code: '300',
                division_code: '330',
                section_codes: []
            })
        }]
    });

    const result = await loadJournalMarketView(
        f.db, 7
    );

    assert.equal(result.highestBidPct, 10);
});

test('loader excludes pair-wide blacklist', async () => {
    const f = fixture({
        relationships: [{
            reviewer_id: 16,
            journal_id: 7,
            status: 'blacklisted',
            released_at: null
        }]
    });

    const result = await loadJournalMarketView(
        f.db, 7
    );

    assert.equal(result.highestBidPct, null);
});

test('loader excludes inactive market participants in SQL', async () => {
    const f = fixture();

    await loadJournalMarketView(f.db, 7);

    assert.match(
        f.queries[0].sql,
        /j.status IN \('draft', 'active'\)/
    );

    assert.match(
        f.queries.find(
            q => q.sql.includes('FROM reviewer_market_bids')
        ).sql,
        /r.is_active = 1/
    );
});
