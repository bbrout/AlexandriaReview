import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const activation = readFileSync(
    new URL(
        '../../lib/services/contract-activation.js',
        import.meta.url
    ),
    'utf8'
);

const market = readFileSync(
    new URL(
        '../../lib/authorReviewerMarketCore.js',
        import.meta.url
    ),
    'utf8'
);

test('activation checks expiry using database clock', () => {
    assert.match(
        activation,
        /proposal_expires_at > NOW\(\)/
    );
});

test('missing expiry fails closed', () => {
    assert.match(
        activation,
        /proposal_expires_at IS NOT NULL/
    );
});

test('expiry enforced before financial reservation', () => {
    const expiry = activation.indexOf(
        "'proposal_expired'"
    );

    const financial = activation.indexOf(
        'const financial = await loadFinancialTerms('
    );

    assert.ok(expiry >= 0);
    assert.ok(financial > expiry);

    assert.match(
        activation,
        /Number\(proposal\.proposal_unexpired\) === 1/
    );
});

test('notification preserves exact decimal ETH', () => {
    assert.match(
        market,
        /const agreedEth = String\(ask\.starting_ask_eth\)/
    );

    assert.doesNotMatch(
        market,
        /Number\(ask\.starting_ask_eth\)/
    );

    assert.equal(
        [...market.matchAll(/\$\{agreedEth\} ETH/g)].length,
        2
    );
});
