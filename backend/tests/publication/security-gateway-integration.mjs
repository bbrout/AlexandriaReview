import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

import {
    createSecurityRepository
} from '../../lib/publication/security-repository.js';

import {
    createPublicationSecurityGateway
} from '../../lib/publication/security-gateway.js';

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
    const state = {
        job: {
            id: '123',
            contract_id: '6',
            status: 'running',
            milestone: 'package_prepared',
            lock_token: 'test-token',
            lock_expires_at:
                '2099-01-01 00:00:00',
            attempt_count: 1,
            integration_identifier:
                'ar-integration-test-123',
            remote_submission_id: 101,
            remote_publication_id: 201,
            package_sha256:
                prepared.report.original.sha256,
            package_bytes:
                String(prepared.report.original.bytes),
            last_error_code: null
        },

        clearances: [],
        events: []
    };

    const metrics = {
        preparations: 0,
        deliveries: 0,
        commits: 0,
        rollbacks: 0
    };

    const faults = {
        insert: false,
        event: false,
        suspend: false,
        lease: false,
        preparation: false
    };

    async function execute(sql, params = []) {
        const q = sql.replace(/\s+/g, ' ').trim();

        if (
            q.startsWith('SELECT * FROM publication_jobs')
        ) {
            assert.match(q, /FOR UPDATE/);

            assert.equal(String(params[0]), '123');

            if (
                faults.lease ||
                state.job.status !== 'running' ||
                state.job.lock_token !== params[1]
            ) {
                return [[]];
            }

            return [[structuredClone(state.job)]];
        }

        if (
            q.startsWith(
                'SELECT * FROM publication_security_clearances'
            )
        ) {
            assert.match(q, /FOR UPDATE/);

            assert.equal(String(params[0]), '123');

            return [structuredClone(state.clearances)];
        }

        if (
            q.startsWith(
                'INSERT INTO publication_security_clearances'
            )
        ) {
            if (faults.insert) {
                throw new Error('injected_clearance_insert_failure');
            }

            assert.equal(params.length, 11);
            assert.equal(state.clearances.length, 0);

            const keys = [
                'publication_job_id',
                'original_sha256',
                'original_bytes',
                'candidate_sha256',
                'candidate_bytes',
                'candidate_storage_path',
                'policy_version',
                'pipeline_version',
                'status',
                'antivirus_status',
                'evidence_json'
            ];

            const row = Object.fromEntries(
                keys.map((key, i) => [key, params[i]])
            );

            row.original_bytes =
                String(row.original_bytes);

            if (row.candidate_bytes !== null) {
                row.candidate_bytes =
                    String(row.candidate_bytes);
            }

            row.approved_at = null;
            row.approved_by_reviewer_id = null;

            state.clearances.push(row);

            return [{ affectedRows: 1 }];
        }

        if (
            q.startsWith('UPDATE publication_jobs') &&
            q.includes("SET status = 'blocked'")
        ) {
            if (faults.suspend) {
                return [{ affectedRows: 0 }];
            }

            state.job.status = 'blocked';
            state.job.last_error_code = params[0];
            state.job.last_error_message = params[1];
            state.job.next_attempt_at = null;
            state.job.lock_token = null;
            state.job.lock_expires_at = null;

            return [{ affectedRows: 1 }];
        }

        if (
            q.startsWith(
                'INSERT INTO publication_job_events'
            )
        ) {
            if (faults.event) {
                throw new Error('injected_security_event_failure');
            }

            state.events.push({
                publication_job_id: params[0],
                event_type: params[1],
                milestone: params[2],
                attempt_number: params[3],
                event_data: JSON.parse(params[4])
            });

            return [{ affectedRows: 1 }];
        }

        throw new Error('Unexpected SQL: ' + q);
    }

    const publicationRepository = {
        async withTransaction(fn) {
            const before = structuredClone(state);

            try {
                const result = await fn({ execute });

                metrics.commits++;

                return result;
            } catch (error) {
                Object.assign(state, before);
                metrics.rollbacks++;
                throw error;
            }
        }
    };

    const securityRepository =
        createSecurityRepository(
            publicationRepository
        );

    async function prepare(input) {
        metrics.preparations++;

        assert.equal(
            input.sha256,
            prepared.report.original.sha256
        );

        assert.equal(
            input.bytes,
            prepared.report.original.bytes
        );

        assert.equal(typeof input.bytes, 'number');

        if (faults.preparation) {
            throw new Error('injected_preparation_failure');
        }

        return structuredClone(prepared);
    }

    const gateway =
        createPublicationSecurityGateway({
            securityRepository,
            prepare
        });

    const request = {
        jobId: 123,
        token: 'test-token',
        source: '/synthetic/package.pdf'
    };

    const adapter = {
        async attachSubmissionFile(input) {
            metrics.deliveries++;

            assert.equal(
                createHash('sha256')
                    .update(input.pdf)
                    .digest('hex'),
                input.sha256
            );

            return {
                verified: true,
                sha256: input.sha256,
                bytes: input.bytes,
                remoteSubmissionId:
                    input.remoteSubmissionId,
                remotePublicationId:
                    input.remotePublicationId,
                remoteSubmissionFileId: 301,
                remoteStorageFileId: 401
            };
        }
    };

    return {
        state,
        metrics,
        faults,
        securityRepository,
        gateway,
        request,
        adapter,

        prepare() {
            return gateway.prepareJob(request);
        },

        deliver() {
            return gateway.deliverSubmissionFile({
                ...request,
                adapter
            });
        }
    };
}

const f = fixture();

const initial =
    await f.securityRepository.getPreparationState(
        123, 'test-token'
    );

check(
    initial.candidate === null,
    'Missing clearance recognized before preparation'
);

check(
    initial.job.id === 123 &&
    typeof initial.job.package_bytes === 'number',
    'Database bigint strings normalized safely'
);

const first = await f.prepare();

check(
    first.status === 'cleared' &&
    first.reused === false,
    'Actual security repository clears clean package'
);

check(
    f.state.clearances.length === 1 &&
    f.state.events.length === 1,
    'Clearance and audit event committed together'
);

check(
    f.state.events[0].event_type ===
        'security_clearance_recorded',
    'Correct security audit event persisted'
);

const restarted =
    createPublicationSecurityGateway({
        securityRepository: f.securityRepository,

        async prepare() {
            throw new Error('Preparation must not repeat');
        }
    });

const replay =
    await restarted.prepareJob(f.request);

check(
    replay.reused === true &&
    f.metrics.preparations === 1,
    'New gateway instance recovers durable clearance'
);

f.state.job.milestone = 'metadata_uploaded';

const result = await f.deliver();

check(
    result.verified &&
    f.metrics.deliveries === 1,
    'Transactional gateway delivers protected bytes'
);

check(
    result.sha256 ===
        f.state.job.package_sha256,
    'Original package identity retained'
);

const correction = fixture(corrected);

const pending = await correction.prepare();

check(
    pending.status ===
        'reviewer_approval_required',
    'Actual repository suspends corrected package'
);

check(
    correction.state.job.status === 'blocked' &&
    correction.state.job.lock_token === null &&
    correction.state.job.lock_expires_at === null,
    'Suspension releases publication lease'
);

check(
    correction.state.clearances.length === 1 &&
    correction.state.events.length === 1,
    'Correction and suspension committed together'
);

await reject(
    () => correction.deliver(),
    /publication_lock_lost/,
    'Suspended correction cannot reach journal'
);

check(
    correction.metrics.deliveries === 0,
    'No journal operation on suspended correction'
);

for (const [fault, pattern] of [
    ['insert', /injected_clearance_insert_failure/],
    ['event', /injected_security_event_failure/]
]) {
    const failed = fixture();

    const before = structuredClone(failed.state);

    failed.faults[fault] = true;

    await reject(
        () => failed.prepare(),
        pattern,
        'Injected ' + fault + ' failure rejected'
    );

    check(
        JSON.stringify(failed.state) ===
            JSON.stringify(before),
        fault + ' failure rolls back durable state'
    );

    failed.faults[fault] = false;

    const recovered = await failed.prepare();

    check(
        recovered.status === 'cleared' &&
        failed.state.clearances.length === 1 &&
        failed.state.events.length === 1,
        'Retry recovers after ' + fault + ' failure'
    );
}

const suspendFailure = fixture(corrected);

const suspendBefore =
    structuredClone(suspendFailure.state);

suspendFailure.faults.suspend = true;

await reject(
    () => suspendFailure.prepare(),
    /security_suspension_failed/,
    'Failed suspension rejects correction'
);

check(
    JSON.stringify(suspendFailure.state) ===
        JSON.stringify(suspendBefore),
    'Failed suspension rolls back clearance'
);

const preparationFailure = fixture();

preparationFailure.faults.preparation = true;

await reject(
    () => preparationFailure.prepare(),
    /injected_preparation_failure/,
    'Preparation process failure propagates'
);

check(
    preparationFailure.state.clearances.length === 0 &&
    preparationFailure.state.events.length === 0,
    'Failed preparation creates no false clearance'
);

preparationFailure.faults.preparation = false;

await preparationFailure.prepare();

check(
    preparationFailure.state.clearances.length === 1,
    'Preparation can recover without resetting review'
);

const advanced = fixture();

advanced.state.job.milestone =
    'metadata_uploaded';

await reject(
    () => advanced.prepare(),
    /security_clearance_out_of_sequence/,
    'Advanced job cannot manufacture missing clearance'
);

check(
    advanced.metrics.preparations === 0,
    'Out-of-sequence job performs no inspection'
);

const badId = fixture();

badId.state.job.id = '9007199254740993';

await reject(
    () => badId.prepare(),
    /invalid_security_job_identity/,
    'Unsafe database identifier rejected'
);

const badSize = fixture();

badSize.state.job.package_bytes = '33554433';

await reject(
    () => badSize.prepare(),
    /invalid_security_job_identity/,
    'Oversized stored package rejected'
);

const corruptBuffer = fixture();

await corruptBuffer.prepare();

const corruptGateway =
    createPublicationSecurityGateway({
        securityRepository:
            corruptBuffer.securityRepository,

        async readPackage(candidate) {
            const pdf = await fs.readFile(
                candidate.storagePath
            );

            pdf[pdf.length - 1] ^= 1;

            return pdf;
        }
    });

await reject(
    () => corruptGateway.loadPackage(
        corruptBuffer.request
    ),
    /cleared_package_checksum_mismatch/,
    'Gateway independently rejects modified buffer'
);

const badHeaderGateway =
    createPublicationSecurityGateway({
        securityRepository:
            corruptBuffer.securityRepository,

        async readPackage(candidate) {
            const pdf = await fs.readFile(
                candidate.storagePath
            );

            pdf[0] = 0xa5;

            return pdf;
        }
    });

await reject(
    () => badHeaderGateway.loadPackage(
        corruptBuffer.request
    ),
    /invalid_cleared_package_header/,
    'Gateway rejects nonliteral PDF header'
);

const lost = fixture();

await lost.prepare();

lost.state.job.milestone =
    'metadata_uploaded';

await reject(
    () => lost.gateway.deliverSubmissionFile({
        ...lost.request,

        adapter: {
            async attachSubmissionFile(input) {
                const response =
                    await lost.adapter.attachSubmissionFile(
                        input
                    );

                lost.faults.lease = true;

                return response;
            }
        }
    }),
    /publication_lock_lost/,
    'Lease loss during journal delivery detected'
);

check(
    lost.metrics.deliveries === 1,
    'Remote operation may have completed before lease loss'
);

lost.faults.lease = false;

const recoveredDelivery = await lost.deliver();

check(
    recoveredDelivery.verified === true,
    'Delivery can be reconciled using stable identity'
);

const changed = fixture();

await changed.prepare();

changed.state.job.milestone =
    'metadata_uploaded';

await reject(
    () => changed.gateway.deliverSubmissionFile({
        ...changed.request,

        adapter: {
            async attachSubmissionFile(input) {
                const response =
                    await changed.adapter.attachSubmissionFile(
                        input
                    );

                changed.state.job.remote_publication_id =
                    999;

                return response;
            }
        }
    }),
    /publication_delivery_state_changed/,
    'Changed remote identity after delivery rejected'
);

console.log(
    'ALL ' + passed +
    ' INTEGRATED SECURITY GATEWAY TESTS PASSED'
);
