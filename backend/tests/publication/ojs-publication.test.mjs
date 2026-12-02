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
        remotePublicationId: '201',
        remoteIssueId: '1',
        remoteGalleyId: '301',
        remoteGalleyFileId: '401',
        integrationIdentifier: 'ar-publication-test',
        sha256: 'a'.repeat(64),
        bytes: 601,
        publishMode: 'continuous'
    };

    const state = {
        mutations: [],
        ignoreMutation: false,
        issue: {
            id: 1,
            published: true,
            datePublished: '2026-06-09'
        },
        publication: {
            id: 201,
            submissionId: 101,
            issueId: null,
            status: 1,
            datePublished: null,
            urlPublished:
                'https://journal.example/article/view/101',
            authors: [{ id: 1 }],
            galleys: [{
                id: 301,
                publicationId: 201,
                submissionFileId: 401
            }]
        },
        checksum: {
            ar_identifier: input.integrationIdentifier,
            publication_id: 201,
            galley_id: 301,
            submission_file_id: 401,
            file_id: 501,
            sha256: input.sha256,
            bytes: input.bytes
        }
    };

    function json(data) {
        return new Response(
            JSON.stringify(data),
            {
                status: 200,
                headers: {
                    'Content-Type': 'application/json'
                }
            }
        );
    }

    const adapter = createOjsAdapter({
        baseUrl:
            'https://journal.example/index.php/test',
        token: 'synthetic-token',

        async fetchImpl(url, options) {
            const path = new URL(url).pathname;

            if (options.method === 'GET') {
                if (path.endsWith('/issues/1')) {
                    return json(state.issue);
                }

                if (path.endsWith('/checksum')) {
                    return json(state.checksum);
                }

                if (path.endsWith('/publications/201')) {
                    return json(state.publication);
                }

                if (path.endsWith('/submissions/101')) {
                    return json({
                        id: 101,
                        currentPublicationId: 201,
                        status: 1,
                        stageId: 5,
                        submissionProgress: '',
                        dateSubmitted: '2026-11-29'
                    });
                }
            }

            if (
                options.method === 'PUT' &&
                path.endsWith('/publications/201')
            ) {
                state.mutations.push('assign');

                if (!state.ignoreMutation) {
                    state.publication.issueId =
                        JSON.parse(options.body).issueId;
                }

                return json(state.publication);
            }

            if (
                options.method === 'PUT' &&
                path.endsWith('/publish')
            ) {
                state.mutations.push('publish');

                if (!state.ignoreMutation) {
                    state.publication.status =
                        state.issue.published ? 3 : 5;

                    if (state.issue.published) {
                        state.publication.datePublished =
                            '2026-12-01';
                    }
                }

                return json(state.publication);
            }

            throw new Error('Unexpected endpoint');
        }
    });

    return { adapter, input, state };
}

const f = fixture();

const assigned = await f.adapter.assignIssue(f.input);

check(assigned.verified, 'Issue assignment verified');
check(assigned.remoteIssueId === '1', 'Issue identity verified');

check(
    (await f.adapter.assignIssue(f.input)).recovered,
    'Issue assignment recovered'
);

check(
    f.state.mutations.length === 1,
    'Issue assignment not duplicated'
);

const unpublished =
    await f.adapter.verifyPublication(f.input);

check(
    !unpublished.published && !unpublished.verified,
    'Unpublished article cannot authorize settlement'
);

const published =
    await f.adapter.publishPublication(f.input);

check(
    published.published && published.verified,
    'Published article independently verified'
);

check(
    published.sha256 === f.input.sha256,
    'Published package checksum verified'
);

check(
    published.remoteGalleyFileId === '401',
    'Published galley file identity verified'
);

check(
    (await f.adapter.publishPublication(f.input)).recovered,
    'Published article recovered without republishing'
);

assert.deepEqual(
    f.state.mutations,
    ['assign', 'publish']
);

check(true, 'No duplicate publication mutations');

const scheduled = fixture();

scheduled.input.publishMode = 'issue';
scheduled.state.issue.published = false;

await scheduled.adapter.assignIssue(scheduled.input);

const pending =
    await scheduled.adapter.publishPublication(
        scheduled.input
    );

check(
    pending.scheduled &&
    !pending.published &&
    !pending.verified,
    'Scheduled article does not authorize settlement'
);

check(
    (
        await scheduled.adapter.publishPublication(
            scheduled.input
        )
    ).recovered,
    'Scheduled publication recovered'
);

check(
    scheduled.state.mutations.length === 2,
    'Scheduled publication not repeated'
);

scheduled.state.issue.published = true;
scheduled.state.publication.status = 3;
scheduled.state.publication.datePublished = '2026-12-01';

check(
    (
        await scheduled.adapter.verifyPublication(
            scheduled.input
        )
    ).verified,
    'Later issue publication independently confirmed'
);

const conflict = fixture();

conflict.state.publication.issueId = 2;

await reject(
    () => conflict.adapter.assignIssue(conflict.input),
    /ojs_existing_issue_assignment_conflict/,
    'Existing conflicting issue is never overwritten'
);

check(
    conflict.state.mutations.length === 0,
    'Issue conflict performs no mutation'
);

const noAuthor = fixture();

await noAuthor.adapter.assignIssue(noAuthor.input);

noAuthor.state.publication.authors = [];

await reject(
    () => noAuthor.adapter.publishPublication(
        noAuthor.input
    ),
    /ojs_publication_authors_missing/,
    'Authorless article cannot be published'
);

check(
    noAuthor.state.mutations.length === 1,
    'Missing authors prevents publication request'
);

const wrongIssue = fixture();

await wrongIssue.adapter.assignIssue(wrongIssue.input);

wrongIssue.state.issue.published = false;

await reject(
    () => wrongIssue.adapter.publishPublication(
        wrongIssue.input
    ),
    /ojs_continuous_issue_not_published/,
    'Continuous publication requires published issue'
);

const wrongFile = fixture();

await wrongFile.adapter.assignIssue(wrongFile.input);

wrongFile.state.checksum.submission_file_id = 999;

await reject(
    () => wrongFile.adapter.publishPublication(
        wrongFile.input
    ),
    /ojs_publication_checksum_mismatch/,
    'Conflicting galley file prevents publication'
);

const wrongHash = fixture();

await wrongHash.adapter.assignIssue(wrongHash.input);

wrongHash.state.checksum.sha256 = 'b'.repeat(64);

await reject(
    () => wrongHash.adapter.publishPublication(
        wrongHash.input
    ),
    /ojs_invalid_galley_file_evidence/,
    'Conflicting checksum prevents publication'
);

const ignored = fixture();

ignored.state.ignoreMutation = true;

await assert.rejects(
    () => ignored.adapter.assignIssue(ignored.input),
    error =>
        error.code ===
            'ojs_issue_assignment_not_verified' &&
        error.outcomeUnknown === true
);

check(true, 'Unverified assignment fails closed');

const ignoredPublish = fixture();

await ignoredPublish.adapter.assignIssue(
    ignoredPublish.input
);

ignoredPublish.state.ignoreMutation = true;

await assert.rejects(
    () => ignoredPublish.adapter.publishPublication(
        ignoredPublish.input
    ),
    error =>
        error.code ===
            'ojs_publication_not_confirmed' &&
        error.outcomeUnknown === true
);

check(true, 'Unverified publication fails closed');

for (const [field, value, pattern] of [
    [
        'datePublished',
        '2099-01-01',
        /ojs_invalid_published_state/
    ],
    [
        'urlPublished',
        'http://journal.example/article/view/101',
        /ojs_invalid_publication_url/
    ],
    [
        'urlPublished',
        'https://user:pass@journal.example/article',
        /ojs_invalid_publication_url/
    ],
    [
        'authors',
        [],
        /ojs_invalid_published_state/
    ]
]) {
    const x = fixture();

    await x.adapter.assignIssue(x.input);
    await x.adapter.publishPublication(x.input);

    x.state.publication[field] = value;

    await reject(
        () => x.adapter.verifyPublication(x.input),
        pattern,
        'Invalid published evidence rejected: ' + field
    );
}

console.log(
    'ALL ' + passed +
    ' OJS PUBLICATION ADAPTER TESTS PASSED'
);
