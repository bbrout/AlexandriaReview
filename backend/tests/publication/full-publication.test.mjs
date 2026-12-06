import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
    createPublicationExecutor
} from '../../lib/publication/execute-publication.js';

const pdf = Buffer.from(
    '%PDF-1.4\nComplete publication fixture\n%%EOF\n'
);

const candidate = Object.freeze({
    sha256: createHash('sha256')
        .update(pdf).digest('hex'),
    bytes: pdf.length
});

const baseUrl =
    'https://journal.example.org/index.php/arj';

const identity = {
    integrationIdentifier: 'ar-full-publication-test',
    remoteSubmissionId: '47',
    remotePublicationId: '47'
};

const proof = {
    ...identity,
    ...candidate,
    verified: true
};

const sequence = [
    'package_prepared',
    'submission_created',
    'metadata_uploaded',
    'submission_file_uploaded',
    'submission_submitted',
    'production_ready',
    'galley_created',
    'galley_attached',
    'galley_verified',
    'issue_assigned',
    'publication_verified'
];

let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:', message);
}

function fixture(options = {}) {
    const calls = [];
    const milestones = [];
    const suspensions = [];

    let confirmed = 0;
    let published = false;
    let renewals = 0;

    let job = {
        id: 123,
        integration_type: 'ojs',
        integration_identifier:
            identity.integrationIdentifier,
        milestone: 'package_prepared',
        status: 'running',
        remote_submission_id: null,
        remote_publication_id: null,
        remote_submission_file_id: null,
        remote_galley_id: null,
        remote_galley_file_id: null,
        remote_issue_id: null
    };

    const galleyProof = {
        ...proof,
        remoteGalleyId: '32',
        remoteGalleyFileId: '159',
        remoteStorageFileId: '128'
    };

    const publishedProof = {
        ...galleyProof,
        remoteIssueId: '1',
        issuePublished: true,
        published: true,
        status: 3,
        publishedAt: '2026-06-09T00:00:00Z',
        publicationUrl:
            baseUrl + '/article/view/47/version/47'
    };

    function operation(name, result) {
        calls.push(name);

        if (options.failAt === name) {
            throw new Error('Interrupted: ' + name);
        }

        return result;
    }

    const repository = {
        async acquireLock() {
            return {
                acquired: true,
                token: 'test-lease',
                job: { ...job }
            };
        },

        async renewLock() {
            renewals++;

            return options.loseLeaseAt !== renewals;
        },

        async recordMilestone(
            jobId, token, milestone, fields
        ) {
            assert.equal(jobId, 123);
            assert.equal(token, 'test-lease');

            assert.equal(
                sequence.indexOf(milestone),
                sequence.indexOf(job.milestone) + 1
            );

            operation('persist:' + milestone);

            job = {
                ...job,
                ...fields,
                milestone
            };

            milestones.push(milestone);

            return {
                advanced: true,
                job: { ...job }
            };
        },

        async suspendJob(jobId, token, state) {
            suspensions.push(state);

            job.status = state.status;

            return { ...job };
        },

        async confirmPublication(
            jobId, token, evidence
        ) {
            operation('confirm');

            assert.equal(jobId, 123);
            assert.equal(token, 'test-lease');
            assert.equal(job.milestone, 'issue_assigned');
            assert.equal(evidence.published, true);
            assert.equal(evidence.sha256, candidate.sha256);
            assert.equal(evidence.bytes, candidate.bytes);
            assert.equal(evidence.submissionId, '47');
            assert.equal(evidence.publicationId, '47');
            assert.equal(evidence.galleyId, '32');
            assert.equal(evidence.issueId, '1');

            confirmed++;

            job = {
                ...job,
                status: 'published',
                milestone: 'publication_verified'
            };

            return {
                confirmed: true,
                job: { ...job }
            };
        }
    };

    const gateway = {
        async prepareJob() {
            return operation('security', {
                status: 'cleared',
                candidate
            });
        },

        async deliverSubmissionFile() {
            return operation('submissionFile', {
                ...proof,
                remoteSubmissionFileId: '148',
                remoteStorageFileId: '110'
            });
        },

        async deliverGalleyFile() {
            return operation('attachGalley', galleyProof);
        },

        async verifyGalleyFile() {
            return operation('verifyGalley', galleyProof);
        }
    };

    const adapter = {
        integrationType: 'ojs',

        async createSubmission() {
            return operation('createSubmission', identity);
        },

        async deliverMetadata() {
            return operation('metadata', proof);
        },

        async deliverContributors() {
            return operation('contributors', {
                ...proof,
                contributorCount: 1
            });
        },

        async verifyContributors() {
            return operation('verifyContributors', {
                ...proof,
                contributorCount: 1
            });
        },

        async readSubmissionFileChecksum() {
            return operation('originalChecksum', {
                ...proof,
                remoteSubmissionFileId: '148',
                remoteStorageFileId: '110'
            });
        },

        async submitSubmission() {
            return operation('submit', proof);
        },

        async promoteToCopyediting() {
            return operation('copyediting', {
                ...proof,
                remoteSubmissionFileId: '157',
                remoteStorageFileId: '110',
                fileStage: 6
            });
        },

        async acceptExternalReview() {
            return operation('accept', proof);
        },

        async promoteToProduction() {
            return operation('production', {
                ...proof,
                remoteSubmissionFileId: '158',
                remoteStorageFileId: '110',
                fileStage: 11
            });
        },

        async sendToProduction() {
            return operation('transfer', proof);
        },

        async readEditorialState() {
            return operation('editorialState', {
                ...identity,
                submitted: true,
                stageId: 5,
                status: 1
            });
        },

        async createGalley() {
            return operation('createGalley', {
                ...identity,
                remoteGalleyId: '32'
            });
        },

        async assignIssue() {
            return operation('assignIssue', {
                ...proof,
                remoteIssueId: '1',
                issuePublished: !options.scheduled
            });
        },

        async publishPublication() {
            if (options.scheduled) {
                return operation('publish', {
                    ...proof,
                    remoteIssueId: '1',
                    scheduled: true,
                    published: false,
                    status: 5
                });
            }

            if (published) {
                return operation(
                    'recoverPublication',
                    publishedProof
                );
            }

            operation('publish');
            published = true;

            return publishedProof;
        },

        async verifyPublication() {
            return operation(
                'verifyPublication',
                publishedProof
            );
        }
    };

    const executor = createPublicationExecutor({
        repository,
        gateway
    });

    const request = {
        jobId: 123,
        source: {},
        adapter,
        metadata: {
            title: 'Synthetic article',
            abstract: 'Synthetic abstract',
            keywords: ['Science'],
            sectionId: 1
        },
        sectionId: 1,
        locale: 'en',
        genreId: 1,

        completion: {
            contributors: [{
                givenName: 'Synthetic',
                familyName: 'Author',
                preferredPublicName: 'Synthetic Author',
                email: 'ar-test@example.org'
            }],
            userGroupId: 14,
            remoteIssueId: '1',
            publishMode:
                options.scheduled ? 'issue' : 'continuous',
            baseUrl
        }
    };

    async function run() {
        const originalFetch = globalThis.fetch;

        globalThis.fetch = async (url, init) => {
            assert.equal(init.credentials, 'omit');

            if (url.includes('/article/view/')) {
                operation('publicArticle');

                return new Response(
                    '<html>Published article</html>',
                    {
                        headers: {
                            'content-type': 'text/html'
                        }
                    }
                );
            }

            assert.ok(url.includes('/article/download/'));

            operation('publicPDF');

            return new Response(
                options.badPDF
                    ? Buffer.from('%PDF-invalid')
                    : pdf,
                {
                    headers: {
                        'content-type': 'application/pdf'
                    }
                }
            );
        };

        try {
            return await executor.execute(request);
        } finally {
            globalThis.fetch = originalFetch;
        }
    }

    return {
        run,
        calls,
        milestones,
        suspensions,
        confirmed: () => confirmed,
        job: () => ({ ...job })
    };
}

{
    const f = fixture();

    const result = await f.run();

    assert.equal(result.status, 'published');
    assert.equal(result.milestone, 'publication_verified');

    pass('Complete publication executor reaches confirmation');

    assert.deepEqual(
        f.milestones,
        sequence.slice(1, -1)
    );

    pass('All ordinary milestones persisted in order');

    assert.equal(f.confirmed(), 1);

    pass('Publication confirmed exactly once');

    assert.ok(
        f.calls.indexOf('contributors') <
        f.calls.indexOf('submit')
    );

    pass('Mandatory contributor precedes submission');

    assert.ok(
        f.calls.indexOf('verifyPublication') <
        f.calls.indexOf('publicPDF')
    );

    pass('Journal verification precedes public verification');

    assert.ok(
        f.calls.indexOf('publicPDF') <
        f.calls.indexOf('confirm')
    );

    pass('Public checksum verification precedes confirmation');

    assert.equal(f.suspensions.length, 0);

    pass('Successful execution requires no suspension');
}

{
    const f = fixture({ scheduled: true });

    const result = await f.run();

    assert.equal(result.status, 'scheduled');
    assert.equal(f.confirmed(), 0);
    assert.equal(f.job().milestone, 'issue_assigned');
    assert.equal(f.suspensions.at(-1).status, 'scheduled');
    assert.ok(!f.calls.includes('publicPDF'));

    pass('Scheduled publication waits without confirmation');
}

{
    const f = fixture({ badPDF: true });

    await assert.rejects(() => f.run());

    assert.equal(f.confirmed(), 0);
    assert.equal(f.job().milestone, 'issue_assigned');
    assert.equal(f.suspensions.at(-1).status, 'blocked');

    pass('Incorrect public PDF prevents durable confirmation');
}

for (const failAt of [
    'security',
    'createSubmission',
    'metadata',
    'submissionFile',
    'contributors',
    'submit',
    'copyediting',
    'accept',
    'production',
    'transfer',
    'createGalley',
    'attachGalley',
    'verifyGalley',
    'assignIssue',
    'verifyContributors',
    'publish',
    'verifyPublication',
    'publicArticle',
    'publicPDF',
    'confirm'
]) {
    const f = fixture({ failAt });

    await assert.rejects(() => f.run());

    assert.equal(f.confirmed(), 0);
    assert.equal(f.suspensions.at(-1).status, 'blocked');

    pass('Interrupted execution fails closed: ' + failAt);
}

for (const milestone of sequence.slice(1, -1)) {
    const f = fixture({
        failAt: 'persist:' + milestone
    });

    await assert.rejects(() => f.run());

    assert.equal(f.confirmed(), 0);

    assert.equal(
        f.job().milestone,
        sequence[sequence.indexOf(milestone) - 1]
    );

    pass('Failed persistence preserves milestone: ' + milestone);
}

for (const loseLeaseAt of [1, 5, 10, 20, 30]) {
    const f = fixture({ loseLeaseAt });

    await assert.rejects(() => f.run());

    assert.equal(f.confirmed(), 0);

    pass('Lost lease prevents confirmation: ' + loseLeaseAt);
}

console.log(
    'ALL ' + passed +
    ' FULL PUBLICATION EXECUTION TESTS PASSED'
);
