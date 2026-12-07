import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createProposalAndSendEmails
} from '../../lib/proposalEngine.js';

function fixture(options = {}) {
    const queries = [];
    const emails = [];

    const proposal = {
        id: 91,
        reviewer_id: 16,
        journal_id: 7,
        agreed_percent: '12.00',
        classification_json: JSON.stringify({
            class_code: '500',
            division_code: '520',
            section_codes: ['523']
        }),
        reviewer_accept_token: 'a'.repeat(64),
        reviewer_reject_token: 'b'.repeat(64),
        journal_accept_token: 'c'.repeat(64),
        journal_reject_token: 'd'.repeat(64),
        ...options.proposal
    };

    const db = {
        async query(sql, params) {
            queries.push({ sql, params });

            assert.match(sql.trim(), /^SELECT/i);

            if (sql.includes('classification_json')) {
                return [
                    options.missing ? [] : [proposal]
                ];
            }

            if (sql.includes('FROM reviewers')) {
                return [[{
                    name: 'Test Reviewer',
                    email: 'reviewer@example.invalid'
                }]];
            }

            if (sql.includes('FROM reviewer_market_stats')) {
                return [[]];
            }

            if (sql.includes('FROM journals')) {
                return [[{
                    journalName: 'Test Journal',
                    journalUrl: 'https://example.invalid',
                    contactEmail: 'journal@example.invalid'
                }]];
            }

            if (sql.includes('COUNT(*)')) {
                return [[{}]];
            }

            throw new Error('Unexpected SQL: ' + sql);
        }
    };

    const args = {
        proposalId: 91,
        reviewerId: 16,
        journalId: 7,

        // Deliberately incorrect caller-supplied terms.
        agreedPercent: 99,

        async sendMail(to, subject, text) {
            emails.push({ to, subject, text });
        }
    };

    return { db, args, queries, emails };
}

test('notification uses exact committed proposal identity', async () => {
    const f = fixture();

    await createProposalAndSendEmails(f.db, f.args);

    assert.deepEqual(
        f.queries[0].params,
        [91, 16, 7]
    );

    assert.match(
        f.queries[0].sql,
        /proposal_expires_at > NOW\(\)/
    );

    assert.equal(f.emails.length, 2);
});

test('both parties receive frozen classification and commission', async () => {
    const f = fixture();

    await createProposalAndSendEmails(f.db, f.args);

    for (const email of f.emails) {
        assert.match(email.text, /Dewey class: 500/);
        assert.match(email.text, /Dewey division: 520/);
        assert.match(email.text, /Dewey sections: 523/);
        assert.match(email.text, /12\.00%/);
        assert.doesNotMatch(email.text, /99%/);
    }
});

test('notification reuses persisted action tokens', async () => {
    const f = fixture();

    await createProposalAndSendEmails(f.db, f.args);

    assert.ok(
        f.emails[0].text.includes('a'.repeat(64))
    );

    assert.ok(
        f.emails[0].text.includes('b'.repeat(64))
    );

    assert.ok(
        f.emails[1].text.includes('c'.repeat(64))
    );

    assert.ok(
        f.emails[1].text.includes('d'.repeat(64))
    );
});

test('repeated notification never rotates tokens', async () => {
    const f = fixture();

    await createProposalAndSendEmails(f.db, f.args);
    await createProposalAndSendEmails(f.db, f.args);

    assert.equal(f.emails.length, 4);
    assert.equal(f.emails[0].text, f.emails[2].text);
    assert.equal(f.emails[1].text, f.emails[3].text);
});

test('missing or consumed proposal sends no email', async () => {
    const f = fixture({ missing: true });

    await createProposalAndSendEmails(f.db, f.args);

    assert.equal(f.emails.length, 0);
    assert.equal(f.queries.length, 1);
});

test('missing proposal identity fails closed', async () => {
    const f = fixture();

    await assert.rejects(
        createProposalAndSendEmails(f.db, {
            ...f.args,
            proposalId: null
        }),
        /proposal_identity_required/
    );

    assert.equal(f.queries.length, 0);
});

test('missing persisted token fails closed', async () => {
    const f = fixture({
        proposal: {
            reviewer_accept_token: null
        }
    });

    await assert.rejects(
        createProposalAndSendEmails(f.db, f.args),
        /invalid_persisted_proposal_tokens/
    );

    assert.equal(f.emails.length, 0);
});

test('duplicate persisted tokens rejected', async () => {
    const f = fixture({
        proposal: {
            journal_accept_token: 'a'.repeat(64)
        }
    });

    await assert.rejects(
        createProposalAndSendEmails(f.db, f.args),
        /invalid_persisted_proposal_tokens/
    );
});

test('invalid frozen commission rejected', async () => {
    const f = fixture({
        proposal: {
            agreed_percent: null
        }
    });

    await assert.rejects(
        createProposalAndSendEmails(f.db, f.args),
        /invalid_proposal_commission/
    );
});

test('notification without mail transport does not mutate database', async () => {
    const f = fixture();

    await createProposalAndSendEmails(f.db, {
        ...f.args,
        sendMail: null
    });

    assert.equal(f.emails.length, 0);
    assert.ok(f.queries.length > 0);
});

