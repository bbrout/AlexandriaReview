import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
    new URL(
        '../../routes/reviewerReviewRoutes.js',
        import.meta.url
    ),
    'utf8'
);

test('Reviewer router has no blockchain signing dependency', () => {
    assert.doesNotMatch(
        source,
        /\bethers\b|DEPLOYER_PRIVATE_KEY|escrowSigner/
    );
});

test('Reviewer router has no blockchain release operation', () => {
    assert.doesNotMatch(
        source,
        /releaseFromAuthor|settlePublishedContract/
    );
});

test('Reviewer router cannot directly mutate financial ledger', () => {
    assert.doesNotMatch(
        source,
        /(?:INSERT INTO|UPDATE|DELETE FROM)\s+author_escrow_transactions/i
    );
});

test('Legacy publication endpoint is retired', () => {
    const start = source.indexOf(
        'router.post("/reviewer/reviews/:contractId/ojs-publish"'
    );

    assert.ok(start >= 0);

    const section = source.slice(start);

    assert.match(section, /res\.status\(410\)/);

    assert.match(
        section,
        /legacy_publication_endpoint_retired/
    );

    assert.doesNotMatch(
        section,
        /await|fetch\(|connection\.execute/
    );
});

test('Final review still creates durable publication job', () => {
    assert.match(
        source,
        /repository\.createJobInTransaction\(/
    );
});

test('Reviewer router contains exactly five HTTP routes', () => {
    const routes = [
        ...source.matchAll(
            /router\.(?:get|post|put|patch|delete)\s*\(/g
        )
    ];

    assert.equal(routes.length, 5);
});
