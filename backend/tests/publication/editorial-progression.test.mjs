import assert from 'node:assert/strict';

import {
    progressEditorial
} from '../../lib/publication/editorial-progression.js';

const identity = Object.freeze({
    integrationIdentifier: 'ar-editorial-test',
    remoteSubmissionId: '47',
    remotePublicationId: '47'
});

const candidate = Object.freeze({
    sha256: 'a'.repeat(64),
    bytes: 601
});

let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:', message);
}

function fixture(options = {}) {
    const calls = [];
    let renewals = 0;
    let checksumReads = 0;

    const evidence = {
        ...identity,
        ...candidate,
        verified: true,
        remoteSubmissionFileId: '148',
        remoteStorageFileId: '110'
    };

    function result(name, data) {
        calls.push(name);

        if (options.fail === name) {
            throw new Error('Interrupted: ' + name);
        }

        return {
            ...data,
            ...options.overrides?.[name]
        };
    }

    const adapter = {
        async readSubmissionFileChecksum() {
            checksumReads++;

            return result(
                checksumReads === 1
                    ? 'original'
                    : 'finalProof',
                evidence
            );
        },

        async submitSubmission() {
            return result('submit', {
                ...identity,
                verified: true
            });
        },

        async promoteToCopyediting(input) {
            assert.equal(
                input.remoteSubmissionFileId,
                '148'
            );

            assert.equal(
                input.originalSubmissionFileId,
                '148'
            );

            assert.equal(
                input.remoteStorageFileId,
                '110'
            );

            return result('copyediting', {
                ...evidence,
                remoteSubmissionFileId: '157',
                fileStage: 6
            });
        },

        async acceptExternalReview() {
            return result('accept', {
                ...identity,
                verified: true
            });
        },

        async promoteToProduction(input) {
            assert.equal(
                input.remoteSubmissionFileId,
                '157'
            );

            assert.equal(
                input.originalSubmissionFileId,
                '148'
            );

            return result('production', {
                ...evidence,
                remoteSubmissionFileId: '158',
                fileStage: 11
            });
        },

        async sendToProduction() {
            return result('transfer', {
                ...identity,
                verified: true
            });
        },

        async readEditorialState() {
            return result('state', {
                ...identity,
                submitted: true,
                stageId: 5,
                status: 1
            });
        }
    };

    const request = {
        adapter,
        identity,
        candidate,
        originalSubmissionFileId: '148',

        async renew() {
            renewals++;

            if (renewals === options.loseLeaseAt) {
                throw new Error('lease_lost');
            }
        },

        async onSubmitted() {
            result('persistSubmitted', {});
        }
    };

    return {
        request,
        calls,
        renewals: () => renewals
    };
}

const sequence = [
    'original',
    'submit',
    'persistSubmitted',
    'copyediting',
    'accept',
    'production',
    'transfer',
    'state',
    'finalProof'
];

{
    const f = fixture();

    const result =
        await progressEditorial(f.request);

    assert.deepEqual(f.calls, sequence);

    pass('Complete editorial sequence in correct order');

    assert.equal(result.verified, true);
    assert.equal(result.stageId, 5);
    assert.equal(result.copyeditingFileId, '157');
    assert.equal(result.productionFileId, '158');

    pass('Final production identity verified');

    assert.equal(result.sha256, candidate.sha256);
    assert.equal(result.bytes, candidate.bytes);

    pass('Cleared package identity preserved');

    assert.ok(Object.isFrozen(result));

    pass('Editorial evidence immutable');

    assert.ok(f.renewals() >= sequence.length);

    pass('Lease renewed throughout progression');
}

for (const name of sequence) {
    const f = fixture({ fail: name });

    await assert.rejects(
        () => progressEditorial(f.request)
    );

    assert.deepEqual(
        f.calls,
        sequence.slice(
            0,
            sequence.indexOf(name) + 1
        )
    );

    pass('Interrupted operation stops progression: ' + name);
}

for (const [name, changes] of [
    ['original', { sha256: 'b'.repeat(64) }],
    ['original', { remoteSubmissionFileId: '149' }],
    ['original', { integrationIdentifier: 'foreign' }],
    ['submit', { verified: false }],
    ['submit', { remotePublicationId: '48' }],
    ['copyediting', { fileStage: 11 }],
    ['copyediting', { remoteStorageFileId: '111' }],
    ['copyediting', { remoteSubmissionFileId: '148' }],
    ['accept', { verified: false }],
    ['production', { fileStage: 6 }],
    ['production', { remoteStorageFileId: '111' }],
    ['production', { remoteSubmissionFileId: '157' }],
    ['production', { bytes: 602 }],
    ['transfer', { verified: false }],
    ['state', { stageId: 4 }],
    ['state', { status: 3 }],
    ['state', { submitted: false }],
    ['finalProof', { remoteStorageFileId: '111' }],
    ['finalProof', { sha256: 'b'.repeat(64) }]
]) {
    const f = fixture({
        overrides: {
            [name]: changes
        }
    });

    await assert.rejects(
        () => progressEditorial(f.request)
    );

    assert.equal(f.calls.at(-1), name);

    pass(
        'Conflicting evidence rejected: ' +
        name + ' / ' + Object.keys(changes)[0]
    );
}

for (let i = 1; i <= 10; i++) {
    const f = fixture({ loseLeaseAt: i });

    await assert.rejects(
        () => progressEditorial(f.request),
        /lease_lost/
    );

    assert.ok(f.calls.length < i);

    pass('Lease loss stops progression at boundary ' + i);
}

{
    const f = fixture();

    await assert.rejects(
        () => progressEditorial({
            ...f.request,
            originalSubmissionFileId: '../148'
        })
    );

    assert.equal(f.calls.length, 0);

    pass('Invalid original file identity rejected locally');
}

{
    const f = fixture();

    await assert.rejects(
        () => progressEditorial({
            ...f.request,
            candidate: {
                ...candidate,
                bytes: 0
            }
        })
    );

    assert.equal(f.calls.length, 0);

    pass('Invalid candidate rejected locally');
}

console.log(
    'ALL ' + passed +
    ' EDITORIAL PROGRESSION TESTS PASSED'
);
