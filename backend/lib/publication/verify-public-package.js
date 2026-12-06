import { createHash } from 'node:crypto';

function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

export async function verifyPublicPackage({
    baseUrl,
    evidence,
    fetchImpl = fetch
} = {}) {
    require(
        evidence?.published === true &&
        typeof evidence.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(evidence.sha256) &&
        Number.isSafeInteger(evidence.bytes) &&
        evidence.bytes > 0 &&
        evidence.bytes <= 32 * 1024 * 1024,
        'public_package_invalid_evidence'
    );

    for (const field of [
        'submissionId',
        'publicationId',
        'galleyId'
    ]) {
        require(
            typeof evidence[field] === 'string' &&
            /^[1-9]\d*$/.test(evidence[field]) &&
            Number.isSafeInteger(
                Number(evidence[field])
            ),
            'public_package_invalid_identity'
        );
    }

    const base = new URL(baseUrl);
    const article = new URL(evidence.publicationUrl);

    require(
        base.protocol === 'https:' &&
        article.protocol === 'https:' &&
        article.origin === base.origin &&
        !base.username &&
        !base.password &&
        !article.username &&
        !article.password &&
        !article.search &&
        !article.hash,
        'public_package_untrusted_url'
    );

    const journalPath =
        base.pathname.replace(/\/+$/, '');

    const expectedPath =
        journalPath +
        '/article/view/' +
        evidence.submissionId +
        '/version/' +
        evidence.publicationId;

    require(
        article.pathname === expectedPath,
        'public_package_article_identity_conflict'
    );

    const download = new URL(article.href);

    download.pathname =
        journalPath +
        '/article/download/' +
        evidence.submissionId +
        '/version/' +
        evidence.publicationId +
        '/' +
        evidence.galleyId;

    const signal = AbortSignal.timeout(30000);

    const page = await fetchImpl(article.href, {
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        signal
    });

    try {
        require(
            page.status === 200 &&
            /^text\/html\b/i.test(
                page.headers.get('content-type') || ''
            ),
            'public_article_unavailable'
        );
    } finally {
        await page.body?.cancel();
    }

    const response = await fetchImpl(
        download.href,
        {
            method: 'GET',
            redirect: 'error',
            credentials: 'omit',
            signal
        }
    );

    try {
        require(
            response.status === 200 &&
            /^application\/pdf\b/i.test(
                response.headers.get('content-type') || ''
            ) &&
            response.body,
            'public_pdf_unavailable'
        );

        const hash = createHash('sha256');

        let bytes = 0;
        let header = Buffer.alloc(0);

        for await (const chunk of response.body) {
            const buffer = Buffer.from(chunk);

            bytes += buffer.length;

            require(
                bytes <= evidence.bytes,
                'public_pdf_exceeds_expected_size'
            );

            if (header.length < 5) {
                header = Buffer.concat([
                    header,
                    buffer.subarray(
                        0, 5 - header.length
                    )
                ]);
            }

            hash.update(buffer);
        }

        require(
            header.toString('ascii') === '%PDF-' &&
            bytes === evidence.bytes &&
            hash.digest('hex') === evidence.sha256,
            'public_pdf_integrity_conflict'
        );

        return Object.freeze({
            verified: true,
            published: true,
            publicationUrl: article.href,
            downloadUrl: download.href,
            sha256: evidence.sha256,
            bytes
        });

    } finally {
        if (
            response.body &&
            !response.body.locked
        ) {
            await response.body.cancel().catch(() => {});
        }
    }
}
