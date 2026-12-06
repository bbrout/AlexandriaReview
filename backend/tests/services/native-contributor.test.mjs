import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildNativeContributor
} from '../../lib/publication/native-contributor.js';

function fixture() {
    return {
        primaryAuthorName: 'Test Author',
        correspondenceEmail:
            'author@example.org'
    };
}

test('Preserve unstructured primary author name', () => {
    const result =
        buildNativeContributor(fixture());

    assert.deepEqual(result, [{
        givenName: 'Test Author',
        familyName: '',
        preferredPublicName: 'Test Author',
        email: 'author@example.org'
    }]);
});

test('Preserve explicitly supplied name components', () => {
    const result =
        buildNativeContributor({
            ...fixture(),
            givenName: 'Test',
            familyName: 'Author'
        });

    assert.equal(result[0].givenName, 'Test');
    assert.equal(result[0].familyName, 'Author');
});

for (const name of [
    'Aristotle',
    'Jean-Pierre van der Meer',
    'María García López',
    '李明',
    'Test Author, MSc'
]) {
    test('Preserve name: ' + name, () => {
        const result =
            buildNativeContributor({
                ...fixture(),
                primaryAuthorName: name
            });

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
    });
}

test('Contributor representation is immutable', () => {
    const result =
        buildNativeContributor(fixture());

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result[0]));
});

test('Ignore unrelated author fields', () => {
    const result =
        buildNativeContributor({
            ...fixture(),
            privateKey: 'secret',
            affiliationDocument:
                'Unstructured author information'
        });

    assert.deepEqual(
        Object.keys(result[0]),
        [
            'givenName',
            'familyName',
            'preferredPublicName',
            'email'
        ]
    );
});

for (const value of [
    null,
    '',
    ' ',
    'Author\nUniversity',
    'Author\tUniversity',
    'a'.repeat(256),
    123
]) {
    test(
        'Reject invalid primary name: ' +
            JSON.stringify(value),
        () => {
            assert.throws(
                () => buildNativeContributor({
                    ...fixture(),
                    primaryAuthorName: value
                }),
                {
                    code:
                        'native_primary_author_name_invalid'
                }
            );
        }
    );
}

for (const email of [
    null,
    '',
    'not-an-email',
    'a@example',
    'a b@example.org',
    'a@example.org\n',
    'a'.repeat(255) + '@example.org'
]) {
    test(
        'Reject invalid correspondence email: ' +
            JSON.stringify(email),
        () => {
            assert.throws(
                () => buildNativeContributor({
                    ...fixture(),
                    correspondenceEmail: email
                }),
                {
                    code:
                        'native_primary_author_email_invalid'
                }
            );
        }
    );
}

test('Reject incomplete structured name', () => {
    assert.throws(
        () => buildNativeContributor({
            ...fixture(),
            givenName: 'Test'
        }),
        {
            code:
                'native_primary_author_components_invalid'
        }
    );
});

test('Reject control characters in family name', () => {
    assert.throws(
        () => buildNativeContributor({
            ...fixture(),
            givenName: 'Test',
            familyName: 'Author\nOther'
        }),
        {
            code:
                'native_primary_author_components_invalid'
        }
    );
});
