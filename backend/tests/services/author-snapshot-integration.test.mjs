import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(
    new URL('../../' + path, import.meta.url),
    'utf8'
);

const market = read('lib/authorReviewerMarketCore.js');
const routes = read('routes/proposalsRoutes.js');
const activation = read('lib/services/contract-activation.js');

test('market proposal persists negotiated snapshot', () => {
    assert.match(market, /proposal_snapshot_json/);
    assert.match(market, /JSON\.stringify\(snapshot\)/);
});

test('snapshot constructed before proposal insertion', () => {
    const start = market.indexOf(
        'const snapshot = createAuthorProposalSnapshot('
    );

    const insert = market.indexOf(
        'const proposal = await createPendingProposal(',
        start
    );

    const commit = market.indexOf(
        'await conn.commit()', insert
    );

    assert.ok(start >= 0);
    assert.ok(insert > start);
    assert.ok(commit > insert);
});

test('journal selection restricted to frozen identities', () => {
    assert.match(routes, /snapshot\.journals\.find/);
    assert.match(routes, /verifySnapshotRelationship\(/);
});

test('activation locks exact negotiated relationship', () => {
    assert.match(activation, /AND c\.id = \?/);
    assert.match(activation, /selected\.relationship_id/);
    assert.match(activation, /verifySnapshotRelationship\(/);
});

test('activation no longer reads latest reviewer terms', () => {
    assert.doesNotMatch(
        activation,
        /FROM reviewer_terms/
    );

    assert.match(
        activation,
        /const terms = snapshot;/
    );
});

test('snapshot verification precedes financial reservation', () => {
    const verification = activation.indexOf(
        'verifySnapshotRelationship('
    );

    const financial = activation.indexOf(
        'const financial = await loadFinancialTerms('
    );

    assert.ok(verification >= 0);
    assert.ok(financial > verification);
});
