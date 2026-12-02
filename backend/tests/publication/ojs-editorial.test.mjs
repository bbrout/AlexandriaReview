import assert from 'node:assert/strict';

import {
    createOjsAdapter
} from '../../lib/publication/adapters/ojs.js';

let passed = 0;

function check(condition, description) {
    assert.ok(condition, description);
    passed++;
    console.log('PASS:', description);
}

async function reject(fn, pattern, description) {
    await assert.rejects(fn, pattern);
    check(true, description);
}

function fixture() {
    const input = {
        remoteSubmissionId: '101',
        remotePublicationId: '201'
    };

    const state = {
        submission: {
            id: 101,
            currentPublicationId: 201,
            stageId: 1,
            status: 1,
            submissionProgress: 'start',
            dateSubmitted: null
        },
        decisions: [],
        mutations: [],
        requests: [],
        ignoreMutation: false,
        failReadback: false
    };

    function response(data, status = 200) {
        return new Response(
            JSON.stringify(data),
            {
                status,
                headers: {
                    'Content-Type': 'application/json'
                }
            }
        );
    }

    const adapter = createOjsAdapter({
        baseUrl: 'https://journal.example/index.php/test',
        token: 'synthetic-test-token',

        async fetchImpl(url, options) {
            const pathname = new URL(url).pathname;
            const method = options.method;

            state.requests.push({ pathname, method });

            if (method === 'GET') {
                if (
                    state.failReadback &&
                    state.mutations.length
                ) {
                    return response(
                        { error: 'unavailable' }, 500
                    );
                }

                if (pathname.endsWith('/decisions')) {
                    return response(state.decisions);
                }

                if (pathname.endsWith('/101')) {
                    return response(state.submission);
                }
            }

            if (
                method === 'PUT' &&
                pathname.endsWith('/submit')
            ) {
                state.mutations.push('submit');

                if (!state.ignoreMutation) {
                    state.submission.submissionProgress = '';
                    state.submission.dateSubmitted =
                        '2026-12-01 12:00:00';
                }

                return response(state.submission);
            }

            if (
                method === 'POST' &&
                pathname.endsWith('/decisions')
            ) {
                const { decision } =
                    JSON.parse(options.body);

                state.mutations.push(decision);

                if (!state.ignoreMutation) {
                    state.decisions.push({
                        id: state.decisions.length + 1,
                        submissionId: 101,
                        decision
                    });

                    state.submission.stageId =
                        decision === 17 ? 4 : 5;
                }

                return response(
                    state.decisions.at(-1) || {},
                    201
                );
            }

            throw new Error('Unexpected editorial request');
        }
    });

    return { adapter, input, state };
}

const f = fixture();

const draft =
    await f.adapter.readEditorialState(f.input);

check(!draft.submitted, 'Draft identified');
check(draft.stageId === 1, 'Submission stage identified');
check(Object.isFrozen(draft), 'Readback evidence immutable');

const submitted =
    await f.adapter.submitSubmission(f.input);

check(submitted.verified, 'Submission verified');
check(submitted.submitted, 'Native submission completed');
check(!submitted.recovered, 'New submission distinguished');

const replay =
    await f.adapter.submitSubmission(f.input);

check(replay.recovered, 'Submitted article recovered');

check(
    f.state.mutations.length === 1,
    'Submission not repeated'
);

const accepted =
    await f.adapter.acceptExternalReview(f.input);

check(accepted.verified, 'External acceptance verified');
check(accepted.stageId === 4, 'Copyediting stage verified');
check(accepted.decision === 17, 'Native acceptance recorded');
check(accepted.decisionId === 1, 'Acceptance identity verified');

const production =
    await f.adapter.sendToProduction(f.input);

check(production.verified, 'Production transfer verified');
check(production.stageId === 5, 'Production stage verified');
check(production.decision === 7, 'Production decision recorded');
check(production.decisionId === 2, 'Production decision identity');

check(
    (
        await f.adapter.acceptExternalReview(f.input)
    ).recovered,
    'Earlier acceptance recovered after production'
);

check(
    (
        await f.adapter.sendToProduction(f.input)
    ).recovered,
    'Production decision recovered'
);

assert.deepEqual(
    f.state.mutations,
    ['submit', 17, 7]
);

check(true, 'No duplicate native editorial operations');

for (const [field, value, pattern] of [
    ['id', 999, /ojs_editorial_identity_mismatch/],
    ['currentPublicationId', 999, /ojs_editorial_identity_mismatch/],
    ['stageId', 99, /ojs_invalid_editorial_state/],
    ['status', '1', /ojs_invalid_editorial_state/]
]) {
    const x = fixture();

    x.state.submission[field] = value;

    await reject(
        () => x.adapter.submitSubmission(x.input),
        pattern,
        'Invalid editorial state rejected: ' + field
    );

    check(
        x.state.mutations.length === 0,
        'Invalid state performs no mutation'
    );
}

const incomplete = fixture();

delete incomplete.state.submission.dateSubmitted;

await reject(
    () => incomplete.adapter.submitSubmission(
        incomplete.input
    ),
    /ojs_incomplete_editorial_state/,
    'Missing submission evidence rejected'
);

const ignored = fixture();

ignored.state.ignoreMutation = true;

await assert.rejects(
    () => ignored.adapter.submitSubmission(ignored.input),
    error =>
        error.code === 'ojs_submission_not_verified' &&
        error.outcomeUnknown === true
);

check(true, 'Successful HTTP without submission rejected');

const failedReadback = fixture();

failedReadback.state.failReadback = true;

await assert.rejects(
    () => failedReadback.adapter.submitSubmission(
        failedReadback.input
    ),
    error =>
        error.code === 'ojs_submission_readback_failed' &&
        error.outcomeUnknown === true
);

check(true, 'Interrupted readback preserves uncertainty');

const premature = fixture();

await reject(
    () => premature.adapter.acceptExternalReview(
        premature.input
    ),
    /ojs_submission_not_ready_for_decision/,
    'Unsubmitted article cannot be accepted'
);

await reject(
    () => premature.adapter.sendToProduction(
        premature.input
    ),
    /ojs_external_review_acceptance_missing/,
    'Production requires external acceptance'
);

check(
    premature.state.mutations.length === 0,
    'Premature decisions perform no mutation'
);

const conflict = fixture();

await conflict.adapter.submitSubmission(conflict.input);

conflict.state.decisions.push({
    id: 1,
    submissionId: 101,
    decision: 17
});

await reject(
    () => conflict.adapter.acceptExternalReview(
        conflict.input
    ),
    /ojs_editorial_history_conflict/,
    'Decision history and stage must agree'
);

const duplicate = fixture();

await duplicate.adapter.submitSubmission(duplicate.input);

duplicate.state.decisions.push(
    { id: 1, submissionId: 101, decision: 17 },
    { id: 2, submissionId: 101, decision: 17 }
);

await reject(
    () => duplicate.adapter.acceptExternalReview(
        duplicate.input
    ),
    /ojs_duplicate_editorial_decision/,
    'Duplicate acceptance history rejected'
);

const foreign = fixture();

foreign.state.decisions.push({
    id: 1,
    submissionId: 999,
    decision: 17
});

await reject(
    () => foreign.adapter.readEditorialDecisions(
        foreign.input
    ),
    /ojs_invalid_editorial_decision/,
    'Foreign submission decision rejected'
);

const noDecision = fixture();

await noDecision.adapter.submitSubmission(
    noDecision.input
);

noDecision.state.ignoreMutation = true;

await assert.rejects(
    () => noDecision.adapter.acceptExternalReview(
        noDecision.input
    ),
    error =>
        error.code ===
            'ojs_editorial_decision_not_verified' &&
        error.outcomeUnknown === true
);

check(true, 'Unpersisted editorial decision rejected');

console.log(
    'ALL ' + passed +
    ' OJS EDITORIAL ADAPTER TESTS PASSED'
);
