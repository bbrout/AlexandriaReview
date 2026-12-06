import test from 'node:test';
import assert from 'node:assert/strict';

import {
    validatePublicProof
} from '../../lib/publication/public-proof.js';

const base =
    'https://journal.example.org/index.php/test';

const evidence = Object.freeze({
    submissionId: '54',
    publicationId: '54',
    galleyId: '33',
    sha256: 'a'.repeat(64),
    bytes: 178500,
    publicationUrl:
        base + '/article/view/54/version/54'
});

const proof = Object.freeze({
    verified: true,
    published: true,
    sha256: evidence.sha256,
    bytes: evidence.bytes,
    publicationUrl: evidence.publicationUrl,
    downloadUrl:
        base + '/article/download/54/version/54/33'
});

test('Accept exact independently verified package', () => {
    const result = validatePublicProof(
        proof, evidence
    );

    assert.deepEqual(result, proof);
    assert.ok(Object.isFrozen(result));
});

for (const [name, invalid] of [
    ['missing proof', null],
    ['empty proof', {}],
    ['unverified proof', {...proof, verified: false}],
    ['unpublished proof', {...proof, published: false}],
    ['incorrect hash', {...proof, sha256: 'b'.repeat(64)}],
    ['incorrect bytes', {...proof, bytes: 178501}],
    ['string bytes', {...proof, bytes: '178500'}],
    ['missing download', {...proof, downloadUrl: null}],
    ['invalid URL', {...proof, downloadUrl: 'invalid'}],
    ['HTTP download', {
        ...proof,
        downloadUrl: proof.downloadUrl.replace(
            'https:', 'http:'
        )
    }],
    ['foreign origin', {
        ...proof,
        downloadUrl: proof.downloadUrl.replace(
            'journal.example.org',
            'foreign.example.org'
        )
    }],
    ['wrong submission', {
        ...proof,
        downloadUrl: base +
            '/article/download/55/version/54/33'
    }],
    ['wrong publication', {
        ...proof,
        downloadUrl: base +
            '/article/download/54/version/55/33'
    }],
    ['wrong galley', {
        ...proof,
        downloadUrl: base +
            '/article/download/54/version/54/34'
    }],
    ['wrong journal context', {
        ...proof,
        downloadUrl: proof.downloadUrl.replace(
            '/index.php/test/',
            '/index.php/other/'
        )
    }],
    ['authenticated download URL', {
        ...proof,
        downloadUrl: proof.downloadUrl.replace(
            'https://',
            'https://user:password@'
        )
    }],
    ['download query string', {
        ...proof,
        downloadUrl: proof.downloadUrl + '?token=test'
    }],
    ['download fragment', {
        ...proof,
        downloadUrl: proof.downloadUrl + '#test'
    }],
    ['wrong article URL', {
        ...proof,
        publicationUrl: base +
            '/article/view/55/version/54'
    }]
]) {
    test('Reject ' + name, () => {
        assert.throws(() =>
            validatePublicProof(invalid, evidence)
        );
    });
}

test('Reject matching but malformed hash', () => {
    assert.throws(() => validatePublicProof(
        {...proof, sha256: 'invalid'},
        {...evidence, sha256: 'invalid'}
    ));
});

test('Reject matching but excessive package size', () => {
    const bytes = 32 * 1024 * 1024 + 1;

    assert.throws(() => validatePublicProof(
        {...proof, bytes},
        {...evidence, bytes}
    ));
});

test('Reject matching but incorrect article identity', () => {
    const publicationUrl =
        base + '/article/view/55/version/54';

    assert.throws(() => validatePublicProof(
        {...proof, publicationUrl},
        {...evidence, publicationUrl}
    ));
});

test('Reject malformed remote identity', () => {
    assert.throws(() => validatePublicProof(
        proof,
        {...evidence, submissionId: '054'}
    ));
});

test('Discard unrelated caller-supplied properties', () => {
    const result = validatePublicProof(
        {
            ...proof,
            arbitrary: 'untrusted',
            verifiedAt: 'invented'
        },
        evidence
    );

    assert.deepEqual(result, proof);
});
