import test from 'node:test';
import assert from 'node:assert/strict';

import {
    decideJournalProposal
} from '../../lib/services/journal-proposal-decision.js';

function fixture(options = {}) {
    const calls = [];

    const row = {
        id: 91,
        reviewer_id: 16,
        journal_id: 7,
        status: 'pending',
        status_reason: null,
        agreed_percent: '12.00',
        unexpired: 1,
        classification_json: JSON.stringify({
            class_code: '500',
            division_code: '520',
            section_codes: []
        }),
        ...options.row
    };

    const conn = {
        async beginTransaction() {
            calls.push('begin');
        },

        async rollback() {
            calls.push('rollback');
        },

        async commit() {
            calls.push('commit');

            if (options.commitFailure) {
                throw new Error('commit_failure');
            }
        },

        release() {
            calls.push('release');
        },

        destroy() {
            calls.push('destroy');
        },

        async query(sql, params) {
            calls.push({ sql, params });

            if (sql.includes('FROM reviewers')) {
                return [[{ id: 16 }]];
            }

            if (sql.includes('AS unexpired')) {
                return [
                    options.lostAuthorization
                        ? []
                        : [row]
                ];
            }

            if (sql.includes("status = 'blacklisted'")) {
                return [
                    options.blocked
                        ? [{ id: 92 }]
                        : []
                ];
            }

            if (sql.includes(
                'SELECT id, classification_json'
            )) {
                return [options.relationships || []];
            }

            if (sql.includes('SET released_at = NOW()')) {
                if (options.releaseFailure) {
                    throw new Error('proposal_release_failed');
                }

                return [{ affectedRows: 2 }];
            }

            if (sql.includes(
                'UPDATE reviewer_journal_blacklist'
            )) {
                return [{
                    affectedRows:
                        options.updateFailure ? 0 : 1
                }];
            }

            if (sql.includes(
                'FROM reviewer_journal_blacklist'
            )) {
                return [[{
                    ...row,
                    status: 'active'
                }]];
            }

            if (sql.includes(
                'FROM reviewer_journal_contracts'
            )) {
                return [[]];
            }

            if (sql.includes(
                'INSERT INTO reviewer_journal_contracts'
            )) {
                if (options.contractFailure) {
                    throw new Error('contract_insert_failed');
                }

                return [{
                    affectedRows: 1,
                    insertId: 101
                }];
            }

            if (sql.includes('UPDATE journals')) {
                return [{ affectedRows: 1 }];
            }

            throw new Error(
                'Unexpected SQL: ' + sql
            );
        }
    };

    const pool = {
        async query(sql, params) {
            calls.push({ sql, params });

            return [
                options.notFound ? [] : [row]
            ];
        },

        async getConnection() {
            calls.push('connection');
            return conn;
        }
    };

    return { pool, calls };
}

const reviewer = {
    proposalId: 91,
    reviewerId: 16,
    role: 'reviewer',
    accepted: true
};

const journal = {
    proposalId: 91,
    journalId: 7,
    libraryId: 3,
    role: 'journal',
    accepted: true
};

function queries(calls, fragment) {
    return calls.filter(
        c => typeof c === 'object' &&
             c.sql.includes(fragment)
    );
}

test('reviewer first acceptance commits', async () => {
    const { pool, calls } = fixture();

    const result = await decideJournalProposal(
        pool, reviewer
    );

    assert.equal(result.status, 'R_accepted');
    assert.equal(result.changed, true);
    assert.ok(calls.includes('commit'));
    assert.ok(calls.includes('release'));

    assert.equal(
        queries(calls,
            'INSERT INTO reviewer_journal_contracts'
        ).length,
        0
    );
});

test('journal first acceptance commits', async () => {
    const { pool, calls } = fixture();

    const result = await decideJournalProposal(
        pool, journal
    );

    assert.equal(result.status, 'J_accepted');
    assert.ok(calls.includes('commit'));

    assert.match(calls[0].sql, /j.library_id = \?/);

    assert.deepEqual(
        calls[0].params,
        [91, 7, 3]
    );
});

test('reviewer authorization scopes exact proposal', async () => {
    const { pool, calls } = fixture();

    await decideJournalProposal(pool, reviewer);

    assert.match(
        calls[0].sql,
        /b.id = \? AND b.reviewer_id = \?/
    );

    assert.deepEqual(calls[0].params, [91, 16]);
});

test('email token is action-specific', async () => {
    const { pool, calls } = fixture();

    await decideJournalProposal(pool, {
        role: 'reviewer',
        accepted: false,
        token: 'test-token'
    });

    assert.match(
        calls[0].sql,
        /b.reviewer_reject_token = \?/
    );
});

test('missing authorization fails closed', async () => {
    const { pool, calls } = fixture();

    await assert.rejects(
        decideJournalProposal(pool, {
            role: 'journal',
            accepted: true,
            proposalId: 91
        }),
        /proposal_authorization_required/
    );

    assert.equal(calls.length, 0);
});

test('unauthorized proposal never opens transaction', async () => {
    const { pool, calls } = fixture({
        notFound: true
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer),
        /proposal_not_found/
    );

    assert.ok(!calls.includes('begin'));
});

test('authorization rechecked after reviewer lock', async () => {
    const { pool, calls } = fixture({
        lostAuthorization: true
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer),
        /proposal_not_found/
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});

test('expired proposal cannot be accepted', async () => {
    const { pool, calls } = fixture({
        row: { unexpired: 0 }
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer),
        /proposal_expired/
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});

test('pair-wide blacklist prevents acceptance', async () => {
    const { pool, calls } = fixture({
        blocked: true
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer),
        /journal_pair_blacklisted/
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});

test('rejection clears all four decision tokens', async () => {
    const { pool, calls } = fixture();

    const result = await decideJournalProposal(
        pool, {
            ...reviewer,
            accepted: false
        }
    );

    assert.equal(result.status, 'blacklisted');

    const update = queries(
        calls,
        'UPDATE reviewer_journal_blacklist'
    )[0];

    for (const role of ['reviewer', 'journal']) {
        for (const action of ['accept', 'reject']) {
            assert.ok(update.sql.includes(
                `${role}_${action}_token = NULL`
            ));
        }
    }

    assert.ok(calls.includes('commit'));
});

test('second acceptance creates exact contract', async () => {
    const { pool, calls } = fixture({
        row: { status: 'J_accepted' }
    });

    const result = await decideJournalProposal(
        pool, reviewer
    );

    assert.equal(result.status, 'active');
    assert.equal(result.contractId, 101);

    assert.equal(
        queries(calls,
            'INSERT INTO reviewer_journal_contracts'
        ).length,
        1
    );

    assert.ok(calls.includes('commit'));
});

test('journal second acceptance creates contract', async () => {
    const { pool, calls } = fixture({
        row: { status: 'R_accepted' }
    });

    const result = await decideJournalProposal(
        pool, journal
    );

    assert.equal(result.status, 'active');
    assert.equal(result.contractId, 101);
    assert.ok(calls.includes('commit'));
});

test('contract creation failure rolls back acceptance', async () => {
    const { pool, calls } = fixture({
        row: { status: 'J_accepted' },
        contractFailure: true
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer),
        /contract_insert_failed/
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});

test('failed proposal update rolls back', async () => {
    const { pool, calls } = fixture({
        updateFailure: true
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer),
        /proposal_transition_failed/
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});

test('repeated acceptance is nonmutating', async () => {
    const { pool, calls } = fixture({
        row: { status: 'R_accepted' }
    });

    const result = await decideJournalProposal(
        pool, reviewer
    );

    assert.equal(result.changed, false);

    assert.equal(
        queries(calls,
            'UPDATE reviewer_journal_blacklist'
        ).length,
        0
    );

    assert.ok(!calls.includes('commit'));
});

test('uncertain commit destroys connection', async () => {
    const { pool, calls } = fixture({
        commitFailure: true
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer),
        /commit_failure/
    );

    assert.ok(calls.includes('destroy'));
    assert.ok(!calls.includes('release'));
});



test('overlapping relationship prevents acceptance', async () => {
    const { pool, calls } = fixture({
        relationships: [{
            id: 92,
            classification_json: JSON.stringify({
                class_code: '500',
                division_code: '520',
                section_codes: ['523']
            })
        }]
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer),
        /journal_classification_overlap/
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});

test('disjoint relationship permits acceptance', async () => {
    const { pool, calls } = fixture({
        relationships: [{
            id: 92,
            classification_json: JSON.stringify({
                class_code: '300',
                division_code: '330',
                section_codes: []
            })
        }]
    });

    const result = await decideJournalProposal(pool, reviewer);

    assert.equal(result.status, 'R_accepted');
    assert.ok(calls.includes('commit'));
});

test('invalid existing classification fails closed', async () => {
    const { pool, calls } = fixture({
        relationships: [{
            id: 92,
            classification_json: null
        }]
    });

    await assert.rejects(
        decideJournalProposal(pool, reviewer)
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});

test('rejection releases other proposals but not active contracts', async () => {
    const { pool, calls } = fixture();

    await decideJournalProposal(pool, {
        ...reviewer,
        accepted: false
    });

    const releases = queries(calls, 'SET released_at = NOW()');

    assert.equal(releases.length, 1);
    assert.deepEqual(releases[0].params, [16, 7, 91]);

    assert.match(
        releases[0].sql,
        /'pending', 'R_accepted', 'J_accepted'/
    );

    assert.doesNotMatch(releases[0].sql, /'active'/);

    for (const role of ['reviewer', 'journal']) {
        for (const action of ['accept', 'reject']) {
            assert.ok(releases[0].sql.includes(
                `${role}_${action}_token = NULL`
            ));
        }
    }

    assert.equal(
        queries(calls, 'UPDATE reviewer_journal_contracts').length,
        0
    );

    assert.ok(calls.includes('commit'));
});

test('failure releasing related proposals rolls back rejection', async () => {
    const { pool, calls } = fixture({
        releaseFailure: true
    });

    await assert.rejects(
        decideJournalProposal(pool, {
            ...reviewer,
            accepted: false
        }),
        /proposal_release_failed/
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});

test('existing pair blacklist prevents duplicate blacklist', async () => {
    const { pool, calls } = fixture({
        blocked: true
    });

    await assert.rejects(
        decideJournalProposal(pool, {
            ...reviewer,
            accepted: false
        }),
        /journal_pair_blacklisted/
    );

    assert.ok(calls.includes('rollback'));
    assert.ok(!calls.includes('commit'));
});
