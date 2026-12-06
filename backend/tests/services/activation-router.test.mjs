import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
    new URL(
        '../../routes/proposalsRoutes.js',
        import.meta.url
    ),
    'utf8'
);

test('Router uses production activation service', () => {
    assert.match(
        source,
        /createContractActivationService\(\{/
    );
});

test('Router uses production financial settings', () => {
    assert.match(
        source,
        /loadFinancialTerms:\s*createFinancialTermsLoader\(\)/
    );
});

test('Legacy contract insertion removed', () => {
    assert.doesNotMatch(
        source,
        /INSERT INTO author_reviewer_contracts/
    );
});

test('Legacy activation call removed', () => {
    assert.doesNotMatch(
        source,
        /activateAuthorReviewerContract\(row\.id\)/
    );
});

test('Author-second acceptance passes token and journal', () => {
    assert.match(
        source,
        /await activateAuthorReviewerContract\(\{\s*blacklistId: row\.id,\s*acceptingParty: "author",\s*token,\s*selectedJournalId: chosen\.id\s*\}\)/
    );
});

test('Reviewer-second acceptance passes token', () => {
    assert.match(
        source,
        /await activateAuthorReviewerContract\(\{\s*blacklistId: row\.id,\s*acceptingParty: "reviewer",\s*token\s*\}\)/
    );
});

test('Notification follows committed activation', () => {
    const start = source.indexOf(
        'async function activateAuthorReviewerContract('
    );

    const end = source.indexOf(
        'async function sendAuthorReviewerContractActiveEmail(',
        start
    );

    const section = source.slice(start, end);

    assert.ok(
        section.indexOf('await service.activate(') <
        section.indexOf(
            'await sendAuthorReviewerContractActiveEmail('
        )
    );
});


test('Rejection consumes all proposal tokens atomically', () => {
    const section = source.slice(
        source.indexOf('async function rejectProposal('),
        source.indexOf('async function acceptAuthorJournal(')
    );

    for (const party of ['author', 'reviewer']) {
        for (const action of ['accept', 'reject']) {
            assert.ok(
                section.includes(
                    party + '_' + action + '_token = NULL'
                )
            );
        }
    }

    assert.match(section, /status IN \('pending', \?\)/);
    assert.match(section, /affectedRows !== 1/);
});

test('First acceptance checks current status and token', () => {
    for (const party of ['author', 'reviewer']) {
        assert.match(
            source,
            new RegExp(
                "AND status = 'pending'\\s+" +
                "AND is_permanent = 0\\s+" +
                "AND " + party + "_accept_token = \\?"
            )
        );
    }
});

test('Separate unsafe token clearing removed', () => {
    assert.doesNotMatch(
        source,
        /clearAuthorReviewer(?:Author|Reviewer)Tokens/
    );
});

test('Journal selection supports reviewer-first acceptance', () => {
    const section = source.slice(
        source.indexOf('async function acceptAuthorJournal('),
        source.indexOf('async function handleAuthorReviewerAuthorDecision(')
    );

    assert.match(section, /row.status === "R_accepted"/);
    assert.match(section, /await activateAuthorReviewerContract/);
});

test('Journal POST delegates to shared acceptance handler', () => {
    assert.match(
        source,
        /return await acceptAuthorJournal\(\s*res, token, journalId/
    );
});
