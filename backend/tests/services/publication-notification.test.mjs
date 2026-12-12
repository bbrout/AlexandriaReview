import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildPublicationNotifications
} from '../../lib/emailTemplates.js';

const fixture = Object.freeze({
    contractId: 9,
    title: 'The Spiral Structure of NGC 3198',
    journalName: 'Alexandria Review Journal',
    publicationUrl:
        'https://journal.example.invalid/article/view/57'
});

function messages(overrides = {}) {
    return buildPublicationNotifications({
        ...fixture,
        ...overrides
    });
}

test('Exactly three recipient-specific notifications', () => {
    assert.deepEqual(
        messages().map(m => m.role),
        ['author', 'reviewer', 'journal']
    );
});

test('All notifications contain verified publication details', () => {
    for (const m of messages()) {
        assert.ok(m.body.includes(fixture.title));
        assert.ok(m.body.includes(fixture.journalName));
        assert.ok(m.body.includes(fixture.publicationUrl));
        assert.ok(m.body.includes('Contract: #9'));
    }
});

test('All notifications contain settlement timing advisory', () => {
    for (const m of messages()) {
        assert.ok(m.body.includes(
            'approximately one hour to complete'
        ));
    }
});

test('Author notification confirms publication', () => {
    const [author] = messages();

    assert.ok(author.body.includes('Dear Author,'));
    assert.ok(author.body.includes(
        'Your submission has completed peer review and has been published.'
    ));
});

test('Reviewer notification confirms final review receipt', () => {
    const [, reviewer] = messages();

    assert.ok(reviewer.body.includes('Dear Reviewer,'));
    assert.ok(reviewer.body.includes(
        'Your final review has been received'
    ));
    assert.ok(reviewer.body.includes(
        'your reviewer compensation'
    ));
});

test('Journal notification identifies journal commission', () => {
    const [, , journal] = messages();

    assert.ok(journal.body.includes(
        'Dear Journal Administrator,'
    ));
    assert.ok(journal.body.includes(
        'your journal commission'
    ));
});

test('No premature payment completion assertions', () => {
    for (const m of messages()) {
        assert.doesNotMatch(
            m.body,
            /has been paid|payment completed|settlement completed|funds transferred/i
        );
    }
});

test('Notifications support either review classification', () => {
    for (const m of messages()) {
        assert.doesNotMatch(
            m.body,
            /\bacceptable\b|\bunacceptable\b/i
        );
    }
});

test('Unrelated private data is excluded', () => {
    const result = messages({
        authorName: 'PRIVATE_AUTHOR_NAME',
        authorEmail: 'PRIVATE_AUTHOR_EMAIL',
        reviewerName: 'PRIVATE_REVIEWER_NAME',
        walletAddress: 'PRIVATE_WALLET',
        submissionToken: 'PRIVATE_TOKEN',
        titleStoragePath: 'PRIVATE_STORAGE_PATH'
    });

    for (const m of result) {
        assert.doesNotMatch(
            JSON.stringify(m),
            /PRIVATE_/
        );
    }
});

test('Invalid contract identifiers are rejected', () => {
    for (const contractId of [
        null, undefined, 0, -1, 1.5, 'invalid'
    ]) {
        assert.throws(() => messages({ contractId }));
    }
});

test('Missing publication details are rejected', () => {
    for (const field of [
        'title',
        'journalName',
        'publicationUrl'
    ]) {
        for (const value of [null, undefined, '', '   ']) {
            assert.throws(() => messages({
                [field]: value
            }));
        }
    }
});

test('Control characters in publication details are rejected', () => {
    for (const field of [
        'title',
        'journalName',
        'publicationUrl'
    ]) {
        for (const value of [
            'invalid\nvalue',
            'invalid\rvalue',
            'invalid\0value'
        ]) {
            assert.throws(() => messages({
                [field]: value
            }));
        }
    }
});

test('Unsafe publication URL schemes are rejected', () => {
    for (const publicationUrl of [
        'javascript:alert(1)',
        'file:///etc/passwd',
        'ftp://example.invalid/article',
        'not-a-url'
    ]) {
        assert.throws(() => messages({ publicationUrl }));
    }
});

test('Publication URLs containing credentials are rejected', () => {
    assert.throws(() => messages({
        publicationUrl:
            'https://user:password@example.invalid/article'
    }));
});

test('Notification output is immutable', () => {
    const result = messages();

    assert.ok(Object.isFrozen(result));

    for (const m of result) {
        assert.ok(Object.isFrozen(m));
    }
});
