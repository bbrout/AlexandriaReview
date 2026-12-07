import {
    evaluateJournalMarketPair
} from './journal-market-eligibility.js';

import {
    classificationsOverlap
} from './journal-classification.js';

import {
    subjectsCompatible
} from '../subjectCompatibility.js';

function price(row) {
    if (
        !row ||
        row.percent_to_journal === null ||
        row.percent_to_journal === undefined ||
        row.percent_to_journal === ''
    ) {
        return null;
    }

    const value = Number(row.percent_to_journal);

    return Number.isFinite(value) &&
           value >= 0 &&
           value <= 100
        ? value
        : null;
}

export function buildJournalMarketView({
    journal,
    actorAsk = null,
    bids = [],
    asks = [],
    relationships = []
}) {
    const context = actorAsk || journal;

    const eligibleBids = bids
        .map(bid => ({
            bid,
            price: price(bid),
            eligibility: evaluateJournalMarketPair(
                bid,
                context,
                relationships
            )
        }))
        .filter(entry =>
            entry.price !== null &&
            entry.eligibility.eligible
        );

    const eligibleAsks = asks.filter(ask => {
        if (price(ask) === null) return false;

        if (
            String(ask.journal_id) ===
            String(context.journal_id)
        ) {
            return true;
        }

        if (!subjectsCompatible(context, ask)) {
            return false;
        }

        // Without an eligible reviewer bid, show
        // indicative competition in this subject.
        if (!eligibleBids.length) return true;

        // A competing ask must compete for an actual
        // reviewer in an overlapping classification.
        return eligibleBids.some(entry => {
            const competing = evaluateJournalMarketPair(
                entry.bid,
                ask,
                relationships
            );

            return competing.eligible &&
                classificationsOverlap(
                    entry.eligibility.classification,
                    competing.classification
                );
        });
    });

    const actorAskPct = price(actorAsk);

    const askPrices = eligibleAsks.map(price);

    if (actorAskPct !== null) {
        askPrices.push(actorAskPct);
    }

    const lowestAskPct = askPrices.length
        ? askPrices.reduce((a, b) => Math.min(a, b))
        : null;

    const highestBidPct = eligibleBids.length
        ? eligibleBids.reduce(
            (highest, entry) =>
                Math.max(highest, entry.price),
            0
        )
        : null;

    return {
        ok: true,
        actorInMarket: Boolean(actorAsk),
        actorAskPct,
        lowestAskPct,
        highestBidPct,
        actorInTheMoney:
            actorAskPct !== null &&
            actorAskPct === lowestAskPct
    };
}
