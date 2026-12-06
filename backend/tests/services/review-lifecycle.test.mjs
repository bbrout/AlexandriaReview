import test from 'node:test';
import assert from 'node:assert/strict';

import {
    validateReviewTransition,
    createReviewLifecycle
} from '../../lib/services/review-lifecycle.js';

function baseline() {
    return {
        contract: {
            id: 101,
            author_id: 14,
            reviewer_id: 16,
            submission_id: 103,
            contract_status: 'active',
            escrow_locked: 1,
            settlement_status: 'not_started',
            review_outcome: null,
            current_revision: 0,
            max_revisions: 3
        },
        events: [],
        actorRole: 'reviewer',
        actorId: 16,
        operation: 'final_review'
    };
}

test('Initial final review permitted', () => {
    assert.deepEqual(
        validateReviewTransition(baseline()),
        { revisionNumber: 0 }
    );
});

test('First revision request permitted', () => {
    const f = baseline();

    f.operation = 'request_revision';

    assert.equal(
        validateReviewTransition(f).revisionNumber,
        1
    );
});

test('Requested author revision permitted', () => {
    const f = baseline();

    f.operation = 'upload_revision';
    f.actorRole = 'author';
    f.actorId = 14;
    f.contract.current_revision = 1;

    f.events = [{
        event_type: 'revision_requested',
        revision_number: 1
    }];

    assert.equal(
        validateReviewTransition(f).revisionNumber,
        1
    );
});

test('Final review after revised upload permitted', () => {
    const f = baseline();

    f.contract.current_revision = 1;

    f.events = [
        {
            event_type: 'revision_uploaded',
            revision_number: 1
        },
        {
            event_type: 'revision_requested',
            revision_number: 1
        }
    ];

    assert.equal(
        validateReviewTransition(f).revisionNumber,
        1
    );
});

for (const [name, mutate, error] of [
    [
        'Wrong reviewer',
        f => f.actorId = 99,
        'review_contract_not_found'
    ],
    [
        'Invalid actor',
        f => f.actorRole = 'journal',
        'invalid_review_actor'
    ],
    [
        'Inactive contract',
        f => f.contract.contract_status = 'fulfilled',
        'review_contract_not_active'
    ],
    [
        'Unreserved contract',
        f => f.contract.escrow_locked = 0,
        'review_contract_not_reserved'
    ],
    [
        'Settlement already started',
        f => f.contract.settlement_status = 'complete',
        'review_contract_not_reserved'
    ],
    [
        'Existing classification',
        f => f.contract.review_outcome = 'acceptable',
        'review_outcome_already_recorded'
    ],
    [
        'Previous final review',
        f => f.events = [{
            event_type: 'final_review_uploaded'
        }],
        'final_review_already_uploaded'
    ],
    [
        'Final review hidden by later event',
        f => f.events = [
            { event_type: 'revision_uploaded' },
            { event_type: 'final_review_uploaded' }
        ],
        'final_review_already_uploaded'
    ],
    [
        'Outstanding revision',
        f => f.events = [{
            event_type: 'revision_requested',
            revision_number: 0
        }],
        'author_revision_outstanding'
    ],
    [
        'Duplicate revision request',
        f => {
            f.operation = 'request_revision';
            f.events = [{
                event_type: 'revision_requested',
                revision_number: 0
            }];
        },
        'revision_already_pending'
    ],
    [
        'Revision limit reached',
        f => {
            f.operation = 'request_revision';
            f.contract.current_revision = 3;
        },
        'maximum_revisions_reached'
    ],
    [
        'Unrequested author revision',
        f => {
            f.actorRole = 'author';
            f.actorId = 14;
            f.operation = 'upload_revision';
        },
        'no_pending_revision_request'
    ],
    [
        'Author attempts final review',
        f => {
            f.actorRole = 'author';
            f.actorId = 14;
        },
        'reviewer_required'
    ],
    [
        'Reviewer attempts author upload',
        f => f.operation = 'upload_revision',
        'author_required'
    ],
    [
        'Revision history mismatch',
        f => f.events = [{
            event_type: 'revision_requested',
            revision_number: 2
        }],
        'revision_history_mismatch'
    ],
    [
        'Invalid revision counter',
        f => f.contract.current_revision = -1,
        'invalid_revision_state'
    ],
    [
        'Unknown operation',
        f => f.operation = 'unknown',
        'invalid_review_operation'
    ]
]) {
    test(name + ' rejected', () => {
        const f = baseline();

        mutate(f);

        assert.throws(
            () => validateReviewTransition(f),
            { code: error }
        );
    });
}

function transactionFixture() {
    const state = {
        calls: [],
        contract: baseline().contract,
        events: [],
        submission: {
            id: 103,
            author_id: 14,
            status: 'under_review'
        },
        jobs: [],
        committed: false,
        rolledBack: false
    };

    const connection = {
        async execute(sql) {
            assert.match(sql, /FOR UPDATE/);

            if (
                sql.includes(
                    'FROM author_reviewer_contracts'
                )
            ) {
                state.calls.push('contract');
                return [[state.contract]];
            }

            if (
                sql.includes(
                    'FROM author_reviewer_contract_events'
                )
            ) {
                state.calls.push('events');
                return [state.events];
            }

            if (sql.includes('FROM submissions')) {
                state.calls.push('submission');
                return [[state.submission]];
            }

            if (sql.includes('FROM publication_jobs')) {
                state.calls.push('jobs');
                return [state.jobs];
            }

            throw new Error('Unexpected SQL');
        }
    };

    const repository = {
        async withTransaction(action) {
            try {
                const result = await action(connection);

                state.committed = true;

                return result;
            } catch (error) {
                state.rolledBack = true;
                throw error;
            }
        }
    };

    const lifecycle =
        createReviewLifecycle({ repository });

    return {
        state,
        connection,
        run: action => lifecycle.mutate({
            contractId: 101,
            actorRole: 'reviewer',
            actorId: 16,
            operation: 'final_review'
        }, action)
    };
}

test('Shared transaction locks all review state', async () => {
    const f = transactionFixture();

    const result = await f.run(async context => {
        assert.equal(context.connection, f.connection);

        assert.deepEqual(f.state.calls, [
            'contract',
            'events',
            'submission',
            'jobs'
        ]);

        assert.equal(
            context.transition.revisionNumber,
            0
        );

        return 'complete';
    });

    assert.equal(result, 'complete');
    assert.equal(f.state.committed, true);
});

test('Existing publication job prevents mutation', async () => {
    const f = transactionFixture();

    f.state.jobs = [{ id: 104 }];

    await assert.rejects(
        f.run(() => assert.fail('Unexpected mutation')),
        { code: 'publication_job_already_exists' }
    );

    assert.equal(f.state.rolledBack, true);
});

test('Published submission cannot be modified', async () => {
    const f = transactionFixture();

    f.state.submission.status = 'published';

    await assert.rejects(
        f.run(() => assert.fail('Unexpected mutation')),
        { code: 'review_submission_not_mutable' }
    );
});

test('Submission ownership mismatch rejected', async () => {
    const f = transactionFixture();

    f.state.submission.author_id = 99;

    await assert.rejects(
        f.run(() => assert.fail('Unexpected mutation')),
        { code: 'review_submission_identity_mismatch' }
    );
});

test('Mutation failure propagates to rollback', async () => {
    const f = transactionFixture();

    await assert.rejects(
        f.run(async () => {
            throw new Error('injected_mutation_failure');
        }),
        /injected_mutation_failure/
    );

    assert.equal(f.state.rolledBack, true);
    assert.equal(f.state.committed, false);
});

for (const value of ['', 'pending', undefined]) {
    test(
        'Invalid classification state rejected: ' + String(value),
        () => {
            const f = baseline();

            f.contract.review_outcome = value;

            assert.throws(
                () => validateReviewTransition(f),
                { code: 'review_outcome_already_recorded' }
            );
        }
    );
}

test('Null revision limit rejected', () => {
    const f = baseline();

    f.contract.max_revisions = null;

    assert.throws(
        () => validateReviewTransition(f),
        { code: 'invalid_revision_state' }
    );
});

test('Null current revision rejected', () => {
    const f = baseline();

    f.contract.current_revision = null;

    assert.throws(
        () => validateReviewTransition(f),
        { code: 'invalid_revision_state' }
    );
});

function cleanupFixture() {
    const state = {
        calls: [],
        removed: [],
        contract: {
            id: 101,
            author_id: 14,
            submission_id: 103
        },
        submission: {
            id: 103,
            author_id: 14,
            paper_storage_path: 'paper-new.pdf',
            abstract_storage_path: 'abstract.pdf'
        }
    };

    const connection = {
        async execute(sql) {
            assert.match(sql, /FOR UPDATE/);

            if (
                sql.includes(
                    'FROM author_reviewer_contracts'
                )
            ) {
                state.calls.push('contract');
                return [[state.contract]];
            }

            if (sql.includes('FROM submissions')) {
                state.calls.push('submission');
                return [[state.submission]];
            }

            throw new Error('Unexpected SQL');
        }
    };

    const repository = {
        async withTransaction(action) {
            return action(connection);
        }
    };

    const lifecycle =
        createReviewLifecycle({ repository });

    return {
        state,
        run: () => lifecycle.cleanupRevision({
            contractId: 101,
            authorId: 14,
            supersededFiles: [{
                kind: 'paper',
                previousPath: '/uploads/paper.pdf',
                replacementPath: '/uploads/paper-new.pdf',
                directory: '/uploads'
            }],
            resolvePath: value => '/uploads/' + value,
            removeFile: file => {
                state.removed.push(file);
                return { removed: true };
            }
        })
    };
}

test('Cleanup locks authoritative submission references', async () => {
    const f = cleanupFixture();

    await f.run();

    assert.deepEqual(f.state.calls, [
        'contract',
        'submission'
    ]);

    assert.equal(f.state.removed.length, 1);

    assert.deepEqual(
        f.state.removed[0].protectedPaths,
        [
            '/uploads/paper-new.pdf',
            '/uploads/abstract.pdf'
        ]
    );
});

test('Cleanup deferred if replacement no longer current', async () => {
    const f = cleanupFixture();

    f.state.submission.paper_storage_path =
        'paper-newer.pdf';

    const result = await f.run();

    assert.equal(result[0].deferred, true);
    assert.equal(f.state.removed.length, 0);
});

test('Cleanup rejects wrong contract owner', async () => {
    const f = cleanupFixture();

    f.state.contract.author_id = 99;

    await assert.rejects(
        f.run(),
        { code: 'revision_cleanup_contract_mismatch' }
    );

    assert.equal(f.state.removed.length, 0);
});

test('Cleanup rejects wrong submission owner', async () => {
    const f = cleanupFixture();

    f.state.submission.author_id = 99;

    await assert.rejects(
        f.run(),
        { code: 'revision_cleanup_submission_mismatch' }
    );

    assert.equal(f.state.removed.length, 0);
});
