import {
    requireConfirmedCandidate
} from '../publication/security-enforcement.js';

function requireState(condition, code) {
    if (!condition) {
        throw Object.assign(new Error(code), { code });
    }
}

function validId(value) {
    return /^[1-9]\d*$/.test(String(value));
}

export async function requirePaymentPublication({
    connection,
    contractId,
    verifyCandidate = requireConfirmedCandidate
}) {
    requireState(
        validId(contractId),
        'invalid_payment_contract_identity'
    );

    const [contracts] = await connection.query(`
        SELECT
            CAST(id AS CHAR) AS id,
            CAST(selected_journal_id AS CHAR) AS journal_id,
            CAST(submission_id AS CHAR) AS submission_id,
            contract_status,
            escrow_locked,
            review_outcome
        FROM author_reviewer_contracts
        WHERE id = ?
        FOR UPDATE
    `, [contractId]);

    requireState(
        contracts.length === 1,
        'payment_contract_missing'
    );

    const contract = contracts[0];

    requireState(
        String(contract.id) === String(contractId) &&
        contract.contract_status === 'active' &&
        Number(contract.escrow_locked) === 1 &&
        ['acceptable', 'unacceptable'].includes(
            contract.review_outcome
        ),
        'payment_contract_not_eligible'
    );

    const [jobs] = await connection.query(`
        SELECT
            CAST(id AS CHAR) AS id,
            CAST(contract_id AS CHAR) AS contract_id,
            CAST(journal_id AS CHAR) AS journal_id,
            CAST(ar_submission_id AS CHAR) AS submission_id,
            status,
            milestone,
            remote_submission_id,
            remote_publication_id,
            remote_galley_id,
            remote_galley_file_id,
            remote_issue_id,
            remote_publication_url,
            remote_published_at,
            publication_verified_at,
            package_sha256,
            CAST(package_bytes AS CHAR) AS package_bytes
        FROM publication_jobs
        WHERE contract_id = ?
        FOR UPDATE
    `, [contractId]);

    requireState(
        jobs.length === 1,
        'payment_publication_missing'
    );

    const job = jobs[0];

    requireState(
        String(job.contract_id) === String(contractId) &&
        validId(job.journal_id) &&
        validId(job.submission_id) &&
        String(job.journal_id) ===
            String(contract.journal_id) &&
        String(job.submission_id) ===
            String(contract.submission_id),
        'payment_publication_identity_mismatch'
    );

    requireState(
        job.status === 'published' &&
        job.milestone === 'publication_verified' &&
        Boolean(job.publication_verified_at) &&
        Boolean(job.remote_published_at),
        'payment_publication_not_verified'
    );

    for (const key of [
        'remote_submission_id',
        'remote_publication_id',
        'remote_galley_id',
        'remote_galley_file_id',
        'remote_issue_id'
    ]) {
        requireState(
            validId(job[key]),
            'payment_publication_remote_identity_missing'
        );
    }

    const id = Number(job.id);
    const bytes = Number(job.package_bytes);

    requireState(
        Number.isSafeInteger(id) &&
        id > 0 &&
        String(id) === String(job.id) &&
        Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        bytes <= 32 * 1024 * 1024 &&
        String(bytes) === String(job.package_bytes) &&
        /^[a-f0-9]{64}$/.test(job.package_sha256),
        'payment_publication_package_invalid'
    );

    let url;

    try {
        url = new URL(job.remote_publication_url);
    } catch {
        throw new Error(
            'payment_publication_url_invalid'
        );
    }

    requireState(
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash,
        'payment_publication_url_invalid'
    );

    await verifyCandidate(
        connection,
        {
            ...job,
            id,
            package_bytes: bytes
        }
    );

    return Object.freeze({
        contractId: String(contractId),
        publicationJobId: String(job.id),
        packageSha256: job.package_sha256
    });
}
