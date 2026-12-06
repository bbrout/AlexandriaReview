function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

export function validatePublicProof(proof, evidence) {
    require(
        proof &&
        typeof proof === 'object' &&
        !Array.isArray(proof) &&
        proof.verified === true &&
        proof.published === true,
        'public_proof_not_verified'
    );

    require(
        evidence &&
        typeof evidence.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(evidence.sha256) &&
        proof.sha256 === evidence.sha256,
        'public_proof_checksum_mismatch'
    );

    require(
        Number.isSafeInteger(evidence.bytes) &&
        evidence.bytes > 0 &&
        evidence.bytes <= 32 * 1024 * 1024 &&
        proof.bytes === evidence.bytes,
        'public_proof_size_mismatch'
    );

    require(
        typeof proof.publicationUrl === 'string' &&
        proof.publicationUrl === evidence.publicationUrl &&
        typeof proof.downloadUrl === 'string',
        'public_proof_url_mismatch'
    );

    let article;
    let download;

    try {
        article = new URL(proof.publicationUrl);
        download = new URL(proof.downloadUrl);
    } catch {
        throw new Error('public_proof_invalid_url');
    }

    for (const url of [article, download]) {
        require(
            url.protocol === 'https:' &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash,
            'public_proof_insecure_url'
        );
    }

    require(
        article.origin === download.origin,
        'public_proof_origin_mismatch'
    );

    for (const id of [
        evidence.submissionId,
        evidence.publicationId,
        evidence.galleyId
    ]) {
        require(
            typeof id === 'string' &&
            /^[1-9]\d*$/.test(id),
            'public_proof_invalid_identity'
        );
    }

    const articleSuffix =
        '/article/view/' +
        evidence.submissionId +
        '/version/' +
        evidence.publicationId;

    require(
        article.pathname.endsWith(articleSuffix),
        'public_proof_article_identity_mismatch'
    );

    const basePath = article.pathname.slice(
        0, -articleSuffix.length
    );

    const expectedDownload =
        basePath +
        '/article/download/' +
        evidence.submissionId +
        '/version/' +
        evidence.publicationId +
        '/' +
        evidence.galleyId;

    require(
        download.pathname === expectedDownload,
        'public_proof_download_identity_mismatch'
    );

    return Object.freeze({
        verified: true,
        published: true,
        publicationUrl: article.href,
        downloadUrl: download.href,
        sha256: evidence.sha256,
        bytes: evidence.bytes
    });
}
