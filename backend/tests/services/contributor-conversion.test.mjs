import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildContributorsFromAuthorMetadata
} from '../../lib/publication/native-contributor.js';

function convert(authorText) {
    return buildContributorsFromAuthorMetadata({
        author: {
            authorText,
            correspondenceEmail:
                'author@example.org'
        }
    });
}

for (const name of [
    'Test Author',
    'Test Author, MSc',
    'Jean-Pierre van der Meer',
    'María García López',
    '李明',
    'Aristotle'
]) {
    test('Preserve public author name: ' + name, () => {
        const result = convert(name);

        assert.equal(result.length, 1);

        assert.equal(
            result[0].preferredPublicName,
            name
        );

        assert.equal(
            result[0].givenName,
            name
        );

        assert.equal(
            result[0].familyName,
            ''
        );

        assert.equal(
            result[0].email,
            'author@example.org'
        );
    });
}

test('Remove surrounding blank lines', () => {
    const result = convert(
        '\n\n Test Author, MSc \n\n'
    );

    assert.equal(
        result[0].preferredPublicName,
        'Test Author, MSc'
    );
});

for (const text of [
    '',
    ' \n ',
    'Author One\nAuthor Two',
    'Author One; Author Two',
    'Author One & Author Two',
    'Author One and Author Two',
    'Author One et al.',
    'Author One\nUniversity of Example',
    'Author One, University of Example',
    'Department of Physics',
    'Example Research Institute',
    'Faculty of Science',
    'Example Laboratory'
]) {
    test(
        'Reject ambiguous metadata: ' +
            JSON.stringify(text),
        () => {
            assert.throws(
                () => convert(text),
                {
                    code:
                        'native_primary_author_name_ambiguous'
                }
            );
        }
    );
}

test('Reject absent author metadata', () => {
    assert.throws(
        () =>
            buildContributorsFromAuthorMetadata(),
        {
            code:
                'native_author_metadata_required'
        }
    );
});

test('Reject invalid correspondence email', () => {
    assert.throws(
        () =>
            buildContributorsFromAuthorMetadata({
                author: {
                    authorText: 'Test Author',
                    correspondenceEmail:
                        'invalid-email'
                }
            }),
        {
            code:
                'native_primary_author_email_invalid'
        }
    );
});
