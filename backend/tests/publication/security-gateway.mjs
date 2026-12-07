import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

import {
    createPublicationSecurityGateway
} from '../../lib/publication/security-gateway.js';

import {
    preparePublicationPackage
} from '../../lib/publication/prepare-publication-package.js';

import {
    normalizeClearance,
    requireClearedCandidate
} from '../../lib/publication/security-clearance.js';

const stage = process.argv[2] || (() => {
        const directory = process.env.AR_SECURITY_TEST_STAGE;
        if (!directory) {
            throw new Error(
                "AR_SECURITY_TEST_STAGE missing: run tests/run-backend-regressions.sh"
            );
        }
        return directory;
    })();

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

const clean = JSON.parse(
    await fs.readFile(
        stage + '/clearance-clean-evidence.json',
        'utf8'
    )
);

const corrected = JSON.parse(
    await fs.readFile(
        stage + '/clearance-corrected-evidence.json',
        'utf8'
    )
);

function fixture(prepared = clean) {
    const job = {
        id: 123,
        milestone: 'package_prepared',
        integration_identifier: 'ar-gateway-test-123',
        remote_submission_id: 101,
        remote_publication_id: 201,
        package_sha256: prepared.report.original.sha256,
        package_bytes: prepared.report.original.bytes
    };

    const state = {
        job,
        clearance: null,
        lease: true,
        preparations: 0,
        deliveries: 0,
        records: 0,
        reads: 0
    };

    function lease() {
        if (!state.lease) {
            throw new Error('publication_lock_lost');
        }
    }

    const repository = {
        async getPreparationState(id, token) {
            lease();

            assert.equal(id, 123);
            assert.equal(token, 'test-token');

            return {
                job: { ...job },
                candidate: state.clearance
                    ? requireClearedCandidate(
                        job, state.clearance
                    )
                    : null
            };
        },

        async recordClearance(id, token, report) {
            lease();

            assert.equal(id, 123);
            assert.equal(token, 'test-token');

            state.records++;

            state.clearance = {
                publication_job_id: job.id,
                ...normalizeClearance(job, report),
                approved_at: null,
                approved_by_reviewer_id: null
            };

            if (
                state.clearance.status !== 'clean_cleared'
            ) {
                state.lease = false;
            }

            return {
                created: true,
                clearance: state.clearance
            };
        },

        async getClearedCandidate(id, token) {
            lease();

            assert.equal(id, 123);
            assert.equal(token, 'test-token');

            state.reads++;

            return requireClearedCandidate(
                job, state.clearance
            );
        }
    };

    const prepare = async input => {
        state.preparations++;

        assert.equal(
            input.sha256, job.package_sha256
        );

        assert.equal(
            input.bytes, job.package_bytes
        );

        return prepared;
    };

    const gateway =
        createPublicationSecurityGateway({
            securityRepository: repository,
            prepare
        });

    const request = {
        jobId: 123,
        token: 'test-token'
    };

    const adapter = {
        async attachSubmissionFile(input) {
            state.deliveries++;

            assert.equal(
                input.integrationIdentifier,
                job.integration_identifier
            );

            assert.equal(
                input.remoteSubmissionId,
                job.remote_submission_id
            );

            assert.equal(
                input.remotePublicationId,
                job.remote_publication_id
            );

            assert.equal(
                input.pdf.length,
                input.bytes
            );

            assert.equal(
                createHash('sha256')
                    .update(input.pdf)
                    .digest('hex'),
                input.sha256
            );

            return {
                remoteSubmissionId:
                    input.remoteSubmissionId,
                remotePublicationId:
                    input.remotePublicationId,
                remoteSubmissionFileId: 301,
                remoteStorageFileId: 401,
                sha256: input.sha256,
                bytes: input.bytes,
                verified: true
            };
        }
    };

    return {
        state,
        repository,
        gateway,
        adapter,
        request,
        prepare,

        async prepareJob() {
            return gateway.prepareJob({
                ...request,
                source: '/synthetic/original.pdf'
            });
        },

        async deliver() {
            return gateway.deliverSubmissionFile({
                ...request,
                adapter,
                genreId: 1
            });
        },

        approve() {
            state.clearance.status =
                'corrected_cleared';

            state.clearance.approved_by_reviewer_id =
                16;

            state.clearance.approved_at =
                new Date();

            state.lease = true;
        }
    };
}

const f = fixture();

const first = await f.prepareJob();

check(
    first.status === 'cleared' &&
    first.reused === false,
    'Clean package cleared automatically'
);

check(
    f.state.preparations === 1 &&
    f.state.records === 1,
    'Preparation recorded exactly once'
);

const second = await f.prepareJob();

check(
    second.reused === true &&
    f.state.preparations === 1 &&
    f.state.records === 1,
    'Durable clearance reused after restart'
);

const loaded = await f.gateway.loadPackage(
    f.request
);

check(
    loaded.pdf.length ===
        f.state.job.package_bytes,
    'Actual protected package bytes retrieved'
);

check(
    createHash('sha256')
        .update(loaded.pdf)
        .digest('hex') ===
        f.state.job.package_sha256,
    'Clean package identity preserved'
);

await reject(
    () => f.deliver(),
    /security_delivery_out_of_sequence/,
    'Premature delivery rejected'
);

check(
    f.state.deliveries === 0,
    'Premature delivery performs no remote request'
);

f.state.job.milestone = 'metadata_uploaded';

const delivered = await f.deliver();

check(
    delivered.verified === true &&
    f.state.deliveries === 1,
    'Cleared bytes delivered and verified'
);

check(
    Object.isFrozen(delivered),
    'Delivery evidence immutable'
);

const correction = fixture(corrected);

const pending = await correction.prepareJob();

check(
    pending.status === 'reviewer_approval_required' &&
    pending.candidate === null,
    'Corrected document awaits reviewer approval'
);

await reject(
    () => correction.gateway.loadPackage(
        correction.request
    ),
    /publication_lock_lost/,
    'Suspended job cannot retrieve delivery bytes'
);

correction.state.lease = true;

await reject(
    () => correction.gateway.loadPackage(
        correction.request
    ),
    /publication_security_not_cleared/,
    'Unapproved derivative cannot be delivered'
);

correction.approve();

const resumed = await correction.prepareJob();

check(
    resumed.status === 'cleared' &&
    resumed.reused === true &&
    correction.state.preparations === 1,
    'Approved derivative resumes without regeneration'
);

correction.state.job.milestone =
    'metadata_uploaded';

const correctedDelivery =
    await correction.deliver();

check(
    correctedDelivery.sha256 ===
        correction.state.clearance.candidate_sha256 &&
    correctedDelivery.sha256 !==
        correction.state.job.package_sha256,
    'Approved derivative rather than original delivered'
);

const lost = fixture();

await lost.prepareJob();

lost.state.lease = false;

await reject(
    () => lost.gateway.loadPackage(lost.request),
    /publication_lock_lost/,
    'Expired or lost lease prevents package retrieval'
);

const interrupted = fixture();

await interrupted.prepareJob();

const interruptedGateway =
    createPublicationSecurityGateway({
        securityRepository: interrupted.repository,

        async readPackage(candidate) {
            const data = await fs.readFile(
                candidate.storagePath
            );

            interrupted.state.lease = false;

            return data;
        }
    });

await reject(
    () => interruptedGateway.loadPackage(
        interrupted.request
    ),
    /publication_lock_lost/,
    'Lease loss during filesystem read detected'
);

const missing = fixture();

await reject(
    () => missing.gateway.loadPackage(
        missing.request
    ),
    /security_clearance_missing/,
    'Missing durable clearance prevents retrieval'
);

const corrupt = fixture();

await corrupt.prepareJob();

corrupt.state.clearance.candidate_sha256 =
    '0'.repeat(64);

await reject(
    () => corrupt.gateway.loadPackage(
        corrupt.request
    ),
    /persisted_candidate_evidence_mismatch/,
    'Tampered candidate identity rejected'
);

const invalid = fixture();

await reject(
    () => invalid.gateway.prepareJob({
        jobId: 0,
        token: 'test-token'
    }),
    /invalid_security_job_request/,
    'Invalid job identifier rejected'
);

await reject(
    () => invalid.gateway.prepareJob({
        jobId: 123,
        token: ''
    }),
    /invalid_security_job_request/,
    'Missing lease token rejected'
);

const unverified = fixture();

await unverified.prepareJob();

unverified.state.job.milestone =
    'metadata_uploaded';

await reject(
    () => unverified.gateway.deliverSubmissionFile({
        ...unverified.request,

        adapter: {
            async attachSubmissionFile() {
                return { verified: false };
            }
        }
    }),
    /remote_package_not_verified/,
    'Unverified remote delivery rejected'
);

const mismatch = fixture();

await mismatch.prepareJob();

mismatch.state.job.milestone =
    'metadata_uploaded';

await reject(
    () => mismatch.gateway.deliverSubmissionFile({
        ...mismatch.request,

        adapter: {
            async attachSubmissionFile(input) {
                return {
                    verified: true,
                    sha256: '0'.repeat(64),
                    bytes: input.bytes
                };
            }
        }
    }),
    /published_candidate_checksum_mismatch/,
    'Incorrect remote checksum rejected'
);

const badRemote = fixture();

await badRemote.prepareJob();

badRemote.state.job.milestone =
    'metadata_uploaded';

await reject(
    () => badRemote.gateway.deliverSubmissionFile({
        ...badRemote.request,

        adapter: {
            async attachSubmissionFile(input) {
                return {
                    verified: true,
                    sha256: input.sha256,
                    bytes: input.bytes,
                    remoteSubmissionId: 999,
                    remotePublicationId: 201,
                    remoteSubmissionFileId: 301,
                    remoteStorageFileId: 401
                };
            }
        }
    }),
    /remote_package_identity_mismatch/,
    'Incorrect remote submission identity rejected'
);

console.log('=== Actual protected preparation test ===');

const originalPath =
    clean.job + '/input/original.pdf';

const actual = await preparePublicationPackage({
    source: originalPath,
    sha256: clean.report.original.sha256,
    bytes: clean.report.original.bytes
});

check(
    actual.report.status ===
        'clean_pending_release',
    'Actual protected Python preparation succeeds'
);

check(
    actual.publication_authorized === false,
    'Preparation alone never authorizes publication'
);

check(
    actual.job !== clean.job,
    'Preparation creates independent protected workspace'
);

check(
    actual.report.original.sha256 ===
        clean.report.original.sha256,
    'Actual preparation preserves original checksum'
);

await reject(
    () => preparePublicationPackage({
        source: originalPath,
        sha256: '0'.repeat(64),
        bytes: clean.report.original.bytes
    }),
    /package_preparation_failed/,
    'Actual preparation rejects incorrect source checksum'
);

await reject(
    () => preparePublicationPackage({
        source: originalPath,
        sha256: clean.report.original.sha256,
        bytes: 33554433
    }),
    /invalid_preparation_size/,
    'Oversized package rejected before process execution'
);

await reject(
    () => preparePublicationPackage({
        source: '../original.pdf',
        sha256: clean.report.original.sha256,
        bytes: clean.report.original.bytes
    }),
    /invalid_preparation_source/,
    'Relative preparation source rejected'
);

console.log(
    'ALL ' + passed +
    ' PUBLICATION SECURITY GATEWAY TESTS PASSED'
);
