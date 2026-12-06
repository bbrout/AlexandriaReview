import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
    verifyPublicPackage
} from '../../lib/publication/verify-public-package.js';

const pdf = Buffer.from(
    '%PDF-1.4\nSynthetic verification fixture\n%%EOF\n'
);

const baseUrl =
    'https://journal.example.org/index.php/arj';

const evidence = {
    published: true,
    submissionId: '47',
    publicationId: '47',
    galleyId: '32',
    publicationUrl:
        baseUrl + '/article/view/47/version/47',
    sha256: createHash('sha256')
        .update(pdf).digest('hex'),
    bytes: pdf.length
};

let passed = 0;

function pass(message) {
    passed++;
    console.log('PASS:', message);
}

function fixture(options = {}) {
    const requests = [];

    return {
        requests,

        async fetchImpl(url, request) {
            requests.push({ url, request });

            assert.equal(request.method, 'GET');
            assert.equal(request.redirect, 'error');
            assert.equal(request.credentials, 'omit');
            assert.equal(request.headers, undefined);

            if (requests.length === 1) {
                return new Response(
                    '<html>Article</html>',
                    {
                        status: options.pageStatus ?? 200,
                        headers: {
                            'content-type': 'text/html'
                        }
                    }
                );
            }

            return new Response(
                options.pdf ?? pdf,
                {
                    status: options.pdfStatus ?? 200,
                    headers: {
                        'content-type':
                            options.contentType ??
                            'application/pdf'
                    }
                }
            );
        }
    };
}

{
    const f = fixture();

    const result = await verifyPublicPackage({
        baseUrl,
        evidence,
        fetchImpl: f.fetchImpl
    });

    assert.equal(result.verified, true);
    assert.equal(result.sha256, evidence.sha256);
    assert.equal(result.bytes, evidence.bytes);

    pass('Exact public package independently verified');

    assert.equal(f.requests.length, 2);

    assert.equal(
        f.requests[1].url,
        baseUrl +
        '/article/download/47/version/47/32'
    );

    pass('Exact public article and galley requested');

    assert.ok(Object.isFrozen(result));

    pass('Public verification evidence immutable');
}

for (const changes of [
    { published: false },
    { sha256: 'invalid' },
    { bytes: 0 },
    { bytes: 33554433 },
    { submissionId: '../47' },
    { publicationId: '0' },
    { galleyId: '0' },
    {
        publicationUrl:
            'https://other.example.org/article/view/47'
    },
    {
        publicationUrl:
            evidence.publicationUrl + '?token=secret'
    },
    {
        publicationUrl:
            evidence.publicationUrl.replace(
                '/view/47/', '/view/48/'
            )
    }
]) {
    const f = fixture();

    await assert.rejects(
        () => verifyPublicPackage({
            baseUrl,
            evidence: {
                ...evidence,
                ...changes
            },
            fetchImpl: f.fetchImpl
        })
    );

    assert.equal(f.requests.length, 0);

    pass(
        'Invalid evidence rejected locally: ' +
        Object.keys(changes)[0]
    );
}

for (const [message, options] of [
    [
        'Unavailable public article rejected',
        { pageStatus: 404 }
    ],
    [
        'Private article rejected',
        { pageStatus: 403 }
    ],
    [
        'Unavailable public PDF rejected',
        { pdfStatus: 404 }
    ],
    [
        'Private PDF rejected',
        { pdfStatus: 403 }
    ],
    [
        'HTML login response rejected',
        { contentType: 'text/html' }
    ],
    [
        'Truncated PDF rejected',
        { pdf: pdf.subarray(0, -1) }
    ],
    [
        'Oversized PDF rejected',
        { pdf: Buffer.concat([pdf, Buffer.from('x')]) }
    ],
    [
        'Modified PDF rejected',
        {
            pdf: Buffer.from(
                pdf.toString().replace(
                    'Synthetic', 'Different'
                )
            )
        }
    ]
]) {
    const f = fixture(options);

    await assert.rejects(
        () => verifyPublicPackage({
            baseUrl,
            evidence,
            fetchImpl: f.fetchImpl
        })
    );

    pass(message);
}

console.log(
    'ALL ' + passed +
    ' PUBLIC PACKAGE VERIFICATION TESTS PASSED'
);
