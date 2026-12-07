import {
    negotiateClassification,
    classificationsOverlap
} from './journal-classification.js';

export function evaluateJournalMarketPair(
    reviewer,
    journal,
    relationships = []
) {
    const pair = relationships.filter(row =>
        String(row.reviewer_id) === String(reviewer.reviewer_id) &&
        String(row.journal_id) === String(journal.journal_id) &&
        row.released_at == null
    );

    if (pair.some(row => row.status === 'blacklisted')) {
        return {
            eligible: false,
            reason: 'blacklisted'
        };
    }

    let classification;

    try {
        classification = negotiateClassification(
            reviewer,
            journal
        );
    } catch {
        return {
            eligible: false,
            reason: 'classification_incompatible'
        };
    }

    for (const row of pair) {
        if (![
            'pending',
            'R_accepted',
            'J_accepted',
            'active'
        ].includes(row.status)) {
            return {
                eligible: false,
                reason: 'unknown_relationship_status'
            };
        }

        const existing = row.classification_json
            ?? row.categories_json;

        if (existing == null) {
            return {
                eligible: false,
                reason: 'relationship_classification_missing'
            };
        }

        try {
            if (classificationsOverlap(
                existing,
                classification
            )) {
                return {
                    eligible: false,
                    reason: 'classification_overlap'
                };
            }
        } catch {
            return {
                eligible: false,
                reason: 'relationship_classification_invalid'
            };
        }
    }

    return {
        eligible: true,
        reason: null,
        classification
    };
}

export function buildReviewerMarketView({
    reviewer,
    actorBid = null,
    bids = [],
    asks = [],
    relationships = []
}) {
    const context = actorBid ?? reviewer;

    if (!context) {
        return {
            actorInMarket: false,
            actorBidPct: null,
            highestBidPct: null,
            lowestAskPct: null,
            actorInTheMoney: false
        };
    }

    const eligibleAsks = asks.filter(ask =>
        evaluateJournalMarketPair(
            context,
            ask,
            relationships
        ).eligible
    );

    const compatibleBids = bids.filter(bid => {
        try {
            negotiateClassification(context, bid);
            return true;
        } catch {
            return false;
        }
    });

    // When asks exist, competitors must be eligible
    // for at least one journal available to the actor.
    const eligibleBids = eligibleAsks.length
        ? compatibleBids.filter(bid =>
            eligibleAsks.some(ask =>
                evaluateJournalMarketPair(
                    bid,
                    ask,
                    relationships
                ).eligible
            )
        )
        : compatibleBids;

    function prices(rows) {
        return rows
            .filter(row => row.percent_to_journal != null)
            .map(row => Number(row.percent_to_journal))
            .filter(p =>
                Number.isFinite(p) && p >= 0 && p <= 100
            );
    }

    const askPrices = prices(eligibleAsks);
    const bidPrices = prices(eligibleBids);

    const lowestAskPct = askPrices.length
        ? Math.min(...askPrices)
        : null;

    const highestBidPct = bidPrices.length
        ? Math.max(...bidPrices)
        : null;

    const actorBidPct = actorBid
        ? Number(actorBid.percent_to_journal)
        : null;

    return {
        actorInMarket: !!actorBid,
        actorBidPct,
        highestBidPct,
        lowestAskPct,
        actorInTheMoney:
            !!actorBid &&
            highestBidPct !== null &&
            actorBidPct === highestBidPct
    };
}
