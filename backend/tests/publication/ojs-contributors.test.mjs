import assert from 'node:assert/strict';

import {
    createContributorOperations
} from '../../lib/publication/ojs-contributors.js';

const input = {
    remoteSubmissionId: '47',
    remotePublicationId: '47',
    userGroupId: 14,
    locale: 'en',
    contributors: [
        {
            givenName: 'Synthetic',
            familyName: 'Author',
            preferredPublicName: 'Synthetic Author',
            email: 'author@example.org'
        },
        {
            givenName: 'Second',
            familyName: 'Contributor',
            preferredPublicName: 'Second Contributor',
            email: 'second@example.org'
        }
    ]
};

let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:', message);
}

function fixture(options = {}) {
    const authors = [];
    let posts = 0;
    let reads = 0;

    const operations =
        createContributorOperations({
            metadataPath(sid, pid) {
                return `api/v1/submissions/${sid}` +
                    `/publications/${pid}`;
            },

            async readPublicationState() {
                return {
                    remoteSubmissionId: '47',
                    remotePublicationId: '47',
                    status: options.status ?? 1
                };
            },

            http: {
                async request(path, request = {}) {
                    assert.equal(
                        path,
                        'api/v1/submissions/47/' +
                        'publications/47/contributors'
                    );

                    if (request.method === 'POST') {
                        posts++;

                        const json = request.json;

                        assert.equal(json.userGroupId, 14);
                        assert.equal(json.publicationId, 47);
                        assert.equal(json.orcid, null);
                        assert.deepEqual(json.affiliations, []);

                        const author = {
                            ...json,
                            id: 100 + authors.length
                        };

                        authors.push(author);

                        if (options.loseResponse === posts) {
                            throw new Error('Response lost');
                        }

                        return {
                            status: 201,
                            data: {
                                ...author,
                                ...options.response
                            }
                        };
                    }

                    reads++;

                    return {
                        status: 200,
                        data: {
                            itemsMax: authors.length,
                            items: structuredClone(authors),
                            ...options.inventory
                        }
                    };
                }
            }
        });

    return {
        operations,
        authors,
        posts: () => posts,
        reads: () => reads
    };
}

{
    const f = fixture();

    const result =
        await f.operations.deliverContributors(input);

    assert.equal(result.verified, true);
    assert.equal(result.recovered, false);
    assert.equal(result.contributorCount, 2);
    assert.deepEqual(result.contributorIds, ['100', '101']);

    pass('Both contributors delivered and verified');

    assert.equal(f.posts(), 2);

    pass('Exactly one creation per contributor');

    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.contributorIds));

    pass('Contributor evidence immutable');

    const replay =
        await f.operations.deliverContributors(input);

    assert.equal(replay.recovered, true);
    assert.equal(f.posts(), 2);

    pass('Complete replay creates no duplicates');

    const verified =
        await f.operations.verifyContributors(input);

    assert.equal(verified.verified, true);
    assert.equal(f.posts(), 2);

    pass('Independent verification performs no mutation');

    f.authors[0].email = 'conflict@example.org';

    await assert.rejects(
        () => f.operations.deliverContributors(input),
        /ojs_existing_contributor_conflict/
    );

    assert.equal(f.posts(), 2);

    pass('Conflicting existing contributor never overwritten');
}

for (const lost of [1, 2]) {
    const f = fixture({ loseResponse: lost });

    await assert.rejects(
        () => f.operations.deliverContributors(input),
        error => error.outcomeUnknown === true
    );

    pass('Lost response preserves uncertainty: ' + lost);

    const recovered =
        await f.operations.deliverContributors(input);

    assert.equal(recovered.verified, true);
    assert.equal(f.posts(), 2);
    assert.equal(f.authors.length, 2);

    pass('Interrupted contributor delivery recovered: ' + lost);
}

for (const changes of [
    { remoteSubmissionId: '../47' },
    { remotePublicationId: '0' },
    { userGroupId: 0 },
    { locale: '../en' },
    { contributors: [] },
    { contributors: [input.contributors[0],
                     input.contributors[0]] },
    {
        contributors: [{
            ...input.contributors[0],
            email: 'invalid-email'
        }]
    },
    {
        contributors: [{
            ...input.contributors[0],
            givenName: ''
        }]
    }
]) {
    const f = fixture();

    await assert.rejects(
        () => f.operations.deliverContributors({
            ...input,
            ...changes
        })
    );

    assert.equal(f.posts(), 0);
    assert.equal(f.reads(), 0);

    pass(
        'Invalid local input rejected: ' +
        Object.keys(changes)[0]
    );
}

{
    const f = fixture({ status: 3 });

    await assert.rejects(
        () => f.operations.deliverContributors(input),
        /ojs_contributor_publication_not_editable/
    );

    assert.equal(f.posts(), 0);

    pass('Published contributor metadata not mutated');
}

{
    const f = fixture({
        inventory: { itemsMax: 101 }
    });

    await assert.rejects(
        () => f.operations.deliverContributors(input),
        /ojs_invalid_contributor_inventory/
    );

    assert.equal(f.posts(), 0);

    pass('Incomplete contributor inventory rejected');
}

{
    const f = fixture({
        response: { id: 999 }
    });

    await assert.rejects(
        () => f.operations.deliverContributors(input),
        error => error.outcomeUnknown === true
    );

    assert.equal(f.posts(), 1);

    pass('Incorrect creation identity fails closed');
}

{
    const f = fixture();

    await assert.rejects(
        () => f.operations.verifyContributors(input),
        /ojs_contributor_delivery_incomplete/
    );

    assert.equal(f.posts(), 0);

    pass('Missing contributors cannot pass verification');
}

console.log(
    'ALL ' + passed +
    ' OJS CONTRIBUTOR TESTS PASSED'
);
