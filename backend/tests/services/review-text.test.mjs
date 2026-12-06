import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
    normalizeReviewText
} from '../../lib/services/review-text.js';

for (const [name, input, expected] of [
    [
        'Single paragraph preserved',
        'This is a referee report.',
        'This is a referee report.'
    ],
    [
        'Hard-wrapped lines joined',
        'This is a long\nreferee report.',
        'This is a long referee report.'
    ],
    [
        'Paragraph boundaries preserved',
        'First\nparagraph.\n\nSecond\nparagraph.',
        'First paragraph.\n\nSecond paragraph.'
    ],
    [
        'Windows line endings normalized',
        'First\r\nline.\r\n\r\nSecond paragraph.',
        'First line.\n\nSecond paragraph.'
    ],
    [
        'Legacy line endings normalized',
        'First\rline.\r\rSecond paragraph.',
        'First line.\n\nSecond paragraph.'
    ],
    [
        'Whitespace-only blank lines preserved as boundaries',
        'First.\n   \nSecond.',
        'First.\n\nSecond.'
    ],
    [
        'Excess blank lines normalized',
        'First.\n\n\n\nSecond.',
        'First.\n\nSecond.'
    ],
    [
        'Mathematical notation preserved',
        'v = H₀d\nwhere H₀ is constant.',
        'v = H₀d where H₀ is constant.'
    ],
    [
        'Literal paragraph marker preserved',
        'Text <<<PARA>>> text.',
        'Text <<<PARA>>> text.'
    ],
    [
        'Empty text handled',
        null,
        ''
    ],
    [
        'Internal spacing preserved',
        'x  =  2',
        'x  =  2'
    ]
]) {
    test(name, () => {
        assert.equal(
            normalizeReviewText(input),
            expected
        );
    });
}

test('Production PDF generator normalizes review text', () => {
    const source = fs.readFileSync(
        new URL(
            '../../routes/reviewerReviewRoutes.js',
            import.meta.url
        ),
        'utf8'
    );

    assert.match(
        source,
        /doc\.fontSize\(12\)\.text\(normalizeReviewText\(reviewText\)/
    );
});
