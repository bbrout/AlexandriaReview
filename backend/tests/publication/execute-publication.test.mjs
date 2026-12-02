import assert from 'node:assert/strict';

import {
    createPublicationExecutor
} from '../../lib/publication/execute-publication.js';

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
    const candidate = {
        sha256: 'a'.repeat(64),
        bytes: 537,
        storagePath: '/synthetic/cleared.pdf'
    };

    const state = {
        job: {
            id: 123,
            status: 'queued',
            milestone: 'package_prepared',
            integration_type: 'ojs',
            integration_identifier: 'ar-test-123',
            remote_submission_id: null,
            remote_publication_id: null,
            remote_submission_file_id: null
        },

        owned: false,
        events: [],
        remote: [],
        renewals: 0,
        suspensions: [],
        clearance: 'cleared',
        refuseLock: false,
        loseLease: false,
        failMilestone: null
    };

    const repository = {
        async acquireLock(id, seconds) {
            assert.equal(id, 123);
            assert.equal(seconds, 600);

            if (state.refuseLock || state.owned) {
                return {
                    acquired: false,
                    reason: 'already_locked'
                };
            }

            state.owned = true;
            state.job.status = 'running';

            return {
                acquired: true,
                token: 'test-token',
                job: structuredClone(state.job)
            };
        },

        async renewLock(id, token, seconds) {
            assert.equal(id, 123);
            assert.equal(token, 'test-token');
            assert.equal(seconds, 600);

            state.renewals++;

            return state.owned && !state.loseLease;
        },

        async recordMilestone(
            id, token, milestone, fields, evidence
        ) {
            assert.equal(id, 123);
            assert.equal(token, 'test-token');
            assert.ok(state.owned);

            if (state.failMilestone === milestone) {
                throw new Error('injected_milestone_failure');
            }

            const expected = {
                package_prepared: 'submission_created',
                submission_created: 'metadata_uploaded',
                metadata_uploaded: 'submission_file_uploaded'
            };

            assert.equal(
                milestone,
                expected[state.job.milestone]
            );

            Object.assign(state.job, fields, {
                milestone
            });

            state.events.push({
                milestone,
                fields,
                evidence
            });

            return {
                advanced: true,
                job: structuredClone(state.job)
            };
        },

        async suspendJob(id, token, options) {
            assert.equal(id, 123);
            assert.equal(token, 'test-token');
            assert.ok(state.owned);

            state.suspensions.push(options);
            state.job.status = options.status;
            state.owned = false;

            return {
                job: structuredClone(state.job)
            };
        }
    };

    const gateway = {
        async prepareJob({ jobId, token }) {
            assert.equal(jobId, 123);
            assert.equal(token, 'test-token');

            if (state.clearance !== 'cleared') {
                state.owned = false;
                state.job.status = 'blocked';

                return {
                    status: state.clearance,
                    candidate: null
                };
            }

            return {
                status: 'cleared',
                candidate
            };
        },

        async deliverSubmissionFile({
            jobId, token, adapter
        }) {
            assert.equal(jobId, 123);
            assert.equal(token, 'test-token');
            assert.equal(adapter.integrationType, 'ojs');

            state.remote.push('file');

            return {
                verified: true,
                sha256: candidate.sha256,
                bytes: candidate.bytes,
                remoteSubmissionFileId: '301',
                remoteStorageFileId: '401'
            };
        }
    };

    const adapter = {
        integrationType: 'ojs',

        async createSubmission(input) {
            assert.equal(
                input.integrationIdentifier,
                'ar-test-123'
            );

            state.remote.push('create');

            return {
                integrationIdentifier:
                    input.integrationIdentifier,
                remoteSubmissionId: '101',
                remotePublicationId: '201',
                created: true,
                recovered: false
            };
        },

        async deliverMetadata(input) {
            assert.equal(
                input.remoteSubmissionId,
                '101'
            );

            assert.equal(
                input.remotePublicationId,
                '201'
            );

            state.remote.push('metadata');

            return {
                verified: true,
                remoteSubmissionId: '101',
                remotePublicationId: '201'
            };
        }
    };

    const executor = createPublicationExecutor({
        repository,
        gateway
    });

    const request = {
        jobId: 123,
        source: '/synthetic/package.pdf',
        adapter,
        metadata: {
            title: 'Synthetic research article'
        },
        sectionId: 1,
        locale: 'en',
        genreId: 1
    };

    return {
        state,
        repository,
        gateway,
        adapter,
        executor,
        request,
        candidate,

        run() {
            return executor.execute(request);
        }
    };
}

const f = fixture();

const completed = await f.run();

check(
    completed.status ===
        'editorial_progression_pending',
    'Execution reaches editorial boundary'
);

check(
    completed.milestone ===
        'submission_file_uploaded',
    'Submission file milestone persisted'
);

assert.deepEqual(
    f.state.remote,
    ['create', 'metadata', 'file']
);

check(
    true,
    'Journal operations performed in correct order'
);

assert.deepEqual(
    f.state.events.map(event => event.milestone),
    [
        'submission_created',
        'metadata_uploaded',
        'submission_file_uploaded'
    ]
);

check(
    true,
    'Every completed operation persisted'
);

check(
    f.state.events[2].evidence.sha256 ===
        f.candidate.sha256,
    'Exact cleared checksum persisted'
);

check(
    f.state.events[2].evidence.bytes ===
        f.candidate.bytes,
    'Exact cleared byte count persisted'
);

check(
    f.state.job.remote_submission_file_id === '301',
    'Verified remote file identifier persisted'
);

check(
    f.state.renewals >= 7,
    'Lease renewed throughout execution'
);

check(
    f.state.owned === false,
    'Lease released at editorial boundary'
);

const replay = await f.run();

check(
    replay.milestone ===
        'submission_file_uploaded' &&
    f.state.remote.length === 3 &&
    f.state.events.length === 3,
    'Completed operations not repeated on restart'
);

for (const status of [
    'reviewer_approval_required',
    'administrative_review_required',
    'blocked'
]) {
    const suspended = fixture();

    suspended.state.clearance = status;

    const result = await suspended.run();

    check(
        result.status === status &&
        suspended.state.remote.length === 0 &&
        suspended.state.events.length === 0,
        'Security outcome prevents delivery: ' + status
    );
}

const busy = fixture();

busy.state.refuseLock = true;

const refused = await busy.run();

check(
    refused.status === 'not_acquired' &&
    busy.state.remote.length === 0,
    'Concurrent execution prevented'
);

const lost = fixture();

lost.state.loseLease = true;

await reject(
    () => lost.run(),
    /publication_execution_lease_lost/,
    'Lost lease prevents execution'
);

check(
    lost.state.remote.length === 0,
    'Lost lease performs no journal mutation'
);

const wrongAdapter = fixture();

wrongAdapter.adapter.integrationType = 'janeway';

await reject(
    () => wrongAdapter.run(),
    /publication_execution_identity_mismatch/,
    'Wrong journal adapter rejected'
);

check(
    wrongAdapter.state.remote.length === 0,
    'Wrong adapter performs no journal operation'
);

const wrongIdentity = fixture();

wrongIdentity.adapter.createSubmission =
    async () => ({
        integrationIdentifier: 'different-article',
        remoteSubmissionId: '101',
        remotePublicationId: '201'
    });

await reject(
    () => wrongIdentity.run(),
    /remote_submission_identity_mismatch/,
    'Incorrect remote submission identity rejected'
);

check(
    wrongIdentity.state.events.length === 0,
    'Incorrect identity creates no milestone'
);

const metadataFailure = fixture();

metadataFailure.adapter.deliverMetadata =
    async () => ({
        verified: false,
        remoteSubmissionId: '101',
        remotePublicationId: '201'
    });

await reject(
    () => metadataFailure.run(),
    /remote_metadata_not_verified/,
    'Unverified metadata rejected'
);

check(
    metadataFailure.state.job.milestone ===
        'submission_created',
    'Previous verified milestone preserved'
);

check(
    metadataFailure.state.job.status === 'blocked',
    'Interrupted execution requires reconciliation'
);

const fileFailure = fixture();

fileFailure.gateway.deliverSubmissionFile =
    async () => ({
        verified: true,
        sha256: 'b'.repeat(64),
        bytes: 537,
        remoteSubmissionFileId: '301'
    });

await reject(
    () => fileFailure.run(),
    /remote_submission_file_not_verified/,
    'Incorrect delivered checksum rejected'
);

check(
    fileFailure.state.job.milestone ===
        'metadata_uploaded',
    'Incorrect file cannot advance milestone'
);

const databaseFailure = fixture();

databaseFailure.state.failMilestone =
    'submission_created';

await reject(
    () => databaseFailure.run(),
    /injected_milestone_failure/,
    'Milestone persistence failure detected'
);

check(
    databaseFailure.state.job.milestone ===
        'package_prepared' &&
    databaseFailure.state.remote.length === 1,
    'Remote operation not confused with durable completion'
);

const uncertain = fixture();

uncertain.repository.recordMilestone =
    async () => {
        throw Object.assign(
            new Error('uncertain commit'),
            {
                code:
                    'PUBLICATION_COMMIT_OUTCOME_UNKNOWN'
            }
        );
    };

await reject(
    () => uncertain.run(),
    /uncertain commit/,
    'Uncertain commit propagates'
);

check(
    uncertain.state.suspensions.length === 0,
    'Uncertain commit triggers no additional mutation'
);

const invalid = fixture();

await reject(
    () => invalid.executor.execute({
        ...invalid.request,
        jobId: 0
    }),
    /invalid_publication_job_id/,
    'Invalid job rejected before lease acquisition'
);

check(
    invalid.state.owned === false,
    'Invalid request acquires no lease'
);

console.log(
    'ALL ' + passed +
    ' PUBLICATION EXECUTION CONTROLLER TESTS PASSED'
);
