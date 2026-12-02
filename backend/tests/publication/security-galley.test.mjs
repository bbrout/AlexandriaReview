import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
    createPublicationSecurityGateway
} from '../../lib/publication/security-gateway.js';

const pdf = Buffer.from(
    '%PDF-1.4\nSynthetic galley package\n%%EOF\n'
);

const candidate = Object.freeze({
    sha256: createHash('sha256')
        .update(pdf)
        .digest('hex'),
    bytes: pdf.length,
    storagePath: '/synthetic/cleared.pdf'
});

let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:', message);
}

function fixture(options = {}) {
    let calls = 0;
    let stateReads = 0;

    const job = {
        id: 123,
        integration_identifier: 'ar-security-galley-test',
        remote_submission_id: '47',
        remote_publication_id: '47',
        remote_galley_id: '32',
        remote_galley_file_id: null,
        milestone: 'galley_created',
        ...options.job
    };

    const evidence = {
        integrationIdentifier:
            job.integration_identifier,
        remoteSubmissionId: '47',
        remotePublicationId: '47',
        remoteGalleyId: '32',
        remoteGalleyFileId: '159',
        remoteStorageFileId: '128',
        sha256: candidate.sha256,
        bytes: candidate.bytes,
        verified: true,
        ...options.evidence
    };

    const securityRepository = {
        async getPreparationState(id, token) {
            assert.equal(id, 123);
            assert.equal(token, 'lease-token');

            stateReads++;

            if (options.loseLease && calls > 0) {
                throw new Error('lease_lost');
            }

            return {
                job: {
                    ...job,
                    ...(calls > 0
                        ? options.changedJob
                        : {})
                },
                candidate: options.noClearance
                    ? null
                    : calls > 0 && options.changedCandidate
                        ? {
                            ...candidate,
                            ...options.changedCandidate
                        }
                        : candidate
            };
        },

        async recordClearance() {
            throw new Error('Unexpected clearance mutation');
        },

        async getClearedCandidate() {
            return candidate;
        }
    };

    const gateway =
        createPublicationSecurityGateway({
            securityRepository,

            prepare: async () => {
                throw new Error('Unexpected preparation');
            },

            readPackage: async () =>
                Buffer.from(options.pdf ?? pdf)
        });

    const adapter = {
        async attachGalleyPdf(input) {
            calls++;

            assert.equal(
                input.integrationIdentifier,
                job.integration_identifier
            );

            assert.equal(input.remoteSubmissionId, '47');
            assert.equal(input.remotePublicationId, '47');
            assert.equal(input.remoteGalleyId, '32');
            assert.equal(input.sha256, candidate.sha256);
            assert.equal(input.bytes, candidate.bytes);
            assert.deepEqual(input.pdf, pdf);
            assert.equal(input.genreId, 1);

            return { ...evidence };
        },

        async readGalleyChecksum(input) {
            calls++;

            assert.equal(input.remoteGalleyId, '32');
            assert.equal(input.sha256, candidate.sha256);
            assert.equal(input.bytes, candidate.bytes);
            assert.equal(input.pdf, undefined);

            return { ...evidence };
        }
    };

    const request = {
        jobId: 123,
        token: 'lease-token',
        adapter,
        genreId: 1
    };

    return {
        gateway,
        request,
        calls: () => calls,
        stateReads: () => stateReads
    };
}

{
    const f = fixture();

    const result =
        await f.gateway.deliverGalleyFile(f.request);

    assert.equal(result.verified, true);
    assert.equal(result.remoteGalleyFileId, '159');
    assert.equal(result.sha256, candidate.sha256);
    assert.equal(result.bytes, candidate.bytes);
    assert.equal(f.calls(), 1);

    pass('Exact cleared PDF delivered to recorded galley');

    assert.ok(Object.isFrozen(result));

    pass('Delivery evidence immutable');

    assert.ok(f.stateReads() >= 3);

    pass('Lease and identity checked around delivery');
}

for (const [options, description] of [
    [
        { noClearance: true },
        'Missing clearance prevents delivery'
    ],
    [
        { job: { milestone: 'metadata_uploaded' } },
        'Premature galley delivery prevented'
    ],
    [
        { job: { remote_galley_id: null } },
        'Missing galley identity rejected'
    ],
    [
        { job: { remote_galley_id: '../32' } },
        'Unsafe galley identity rejected'
    ],
    [
        { job: { integration_identifier: '' } },
        'Missing integration identity rejected'
    ],
    [
        { pdf: Buffer.from('wrong') },
        'Incorrect local package size rejected'
    ],
    [
        { pdf: Buffer.alloc(pdf.length) },
        'Invalid local PDF header rejected'
    ],
    [
        {
            pdf: Buffer.concat([
                pdf.subarray(0, pdf.length - 1),
                Buffer.from('X')
            ])
        },
        'Changed local package checksum rejected'
    ]
]) {
    const f = fixture(options);

    await assert.rejects(
        () => f.gateway.deliverGalleyFile(f.request)
    );

    assert.equal(f.calls(), 0);

    pass(description);
}

for (const [evidence, description] of [
    [{ verified: false }, 'Unverified attachment rejected'],
    [{ sha256: 'b'.repeat(64) }, 'Wrong checksum rejected'],
    [{ bytes: 1 }, 'Wrong byte count rejected'],
    [{ integrationIdentifier: 'foreign' }, 'Foreign integration rejected'],
    [{ remoteSubmissionId: '48' }, 'Foreign submission rejected'],
    [{ remotePublicationId: '48' }, 'Foreign publication rejected'],
    [{ remoteGalleyId: '33' }, 'Foreign galley rejected'],
    [{ remoteGalleyFileId: '0' }, 'Invalid galley file rejected'],
    [{ remoteStorageFileId: '../128' }, 'Invalid storage identity rejected']
]) {
    const f = fixture({ evidence });

    await assert.rejects(
        () => f.gateway.deliverGalleyFile(f.request)
    );

    assert.equal(f.calls(), 1);

    pass(description);
}

for (const [options, description] of [
    [
        { loseLease: true },
        'Lost lease prevents successful delivery acknowledgement'
    ],
    [
        { changedJob: { remote_galley_id: '33' } },
        'Changed galley identity detected after delivery'
    ],
    [
        { changedJob: { milestone: 'galley_attached' } },
        'Unexpected milestone change detected'
    ],
    [
        { changedCandidate: { sha256: 'c'.repeat(64) } },
        'Changed clearance detected after delivery'
    ]
]) {
    const f = fixture(options);

    await assert.rejects(
        () => f.gateway.deliverGalleyFile(f.request)
    );

    assert.equal(f.calls(), 1);

    pass(description);
}

for (const milestone of [
    'galley_attached',
    'galley_verified',
    'issue_assigned'
]) {
    const f = fixture({
        job: {
            milestone,
            remote_galley_file_id: '159'
        }
    });

    const result =
        await f.gateway.verifyGalleyFile(f.request);

    assert.equal(result.verified, true);
    assert.equal(result.remoteGalleyFileId, '159');
    assert.equal(f.calls(), 1);

    pass('Independent verification at ' + milestone);
}

{
    const f = fixture({
        job: {
            milestone: 'galley_attached',
            remote_galley_file_id: '160'
        }
    });

    await assert.rejects(
        () => f.gateway.verifyGalleyFile(f.request),
        /remote_galley_file_identity_mismatch/
    );

    pass('Recorded galley file identity enforced');
}

{
    const f = fixture({
        job: {
            milestone: 'galley_attached'
        }
    });

    await assert.rejects(
        () => f.gateway.verifyGalleyFile(f.request)
    );

    assert.equal(f.calls(), 0);

    pass('Missing recorded galley file prevents verification');
}

{
    const f = fixture();

    await assert.rejects(
        () => f.gateway.verifyGalleyFile(f.request)
    );

    assert.equal(f.calls(), 0);

    pass('Verification cannot precede attachment milestone');
}

{
    const f = fixture({
        job: {
            milestone: 'galley_attached',
            remote_galley_file_id: '159'
        },
        loseLease: true
    });

    await assert.rejects(
        () => f.gateway.verifyGalleyFile(f.request)
    );

    pass('Lease loss prevents verification acknowledgement');
}

console.log(
    'ALL ' + passed +
    ' SECURITY GALLEY TESTS PASSED'
);
