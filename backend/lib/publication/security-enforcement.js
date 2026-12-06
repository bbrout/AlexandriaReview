import {
    validatePublicProof
} from './public-proof.js';

import {
    requireClearedCandidate
} from './security-clearance.js';

function require(condition, code) {
    if (!condition) {
        const error = new Error(code);
        error.code = code;
        throw error;
    }
}

export async function requireDurableClearance(
    connection,
    job
) {
    const [rows] = await connection.execute(
        `SELECT *
         FROM publication_security_clearances
         WHERE publication_job_id = ?
         FOR UPDATE`,
        [job.id]
    );

    require(
        rows.length === 1,
        'security_clearance_missing'
    );

    return requireClearedCandidate(job, rows[0]);
}

export function requireCandidateEvidence(
    candidate,
    evidence
) {
    require(
        evidence &&
        evidence.sha256 === candidate.sha256,
        'published_candidate_checksum_mismatch'
    );

    require(
        Number.isSafeInteger(evidence.bytes) &&
        evidence.bytes === candidate.bytes,
        'published_candidate_size_mismatch'
    );

    return true;
}

export async function requireConfirmedCandidate(
    connection,
    job
) {
    const candidate = await requireDurableClearance(
        connection, job
    );

    const [events] = await connection.execute(
        `SELECT event_data
         FROM publication_job_events
         WHERE publication_job_id = ?
           AND event_type = 'publication_confirmed'
           AND milestone = 'publication_verified'
         ORDER BY id
         FOR UPDATE`,
        [job.id]
    );

    require(
        events.length === 1,
        'publication_confirmation_evidence_missing_or_duplicate'
    );

    const evidence =
        typeof events[0].event_data === 'string'
            ? JSON.parse(events[0].event_data)
            : events[0].event_data;

    requireCandidateEvidence(candidate, evidence);

    const identifiers = {
        submissionId: job.remote_submission_id,
        publicationId: job.remote_publication_id,
        galleyId: job.remote_galley_id,
        issueId: job.remote_issue_id,
        publicationUrl: job.remote_publication_url
    };

    for (const [key, value] of Object.entries(
        identifiers
    )) {
        require(
            typeof value === 'string' &&
            value.length > 0 &&
            evidence[key] === value,
            'publication_confirmation_identity_mismatch'
        );
    }

    require(
        typeof evidence.publishedAt === 'string' &&
        Number.isFinite(Date.parse(evidence.publishedAt)) &&
        Date.parse(evidence.publishedAt) <= Date.now(),
        'invalid_confirmation_publication_date'
    );

    require(
        evidence.publicProofVersion === 1 &&
        evidence.publicProof,
        'publication_public_proof_missing'
    );

    validatePublicProof(
        evidence.publicProof,
        evidence
    );

    const recordedValue = job.remote_published_at;

    const recordedDate =
        recordedValue instanceof Date
            ? recordedValue.getTime()
            : typeof recordedValue === 'string' &&
              /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/
                  .test(recordedValue)
                ? Date.parse(
                    recordedValue.replace(' ', 'T') + 'Z'
                )
                : NaN;

    require(
        Number.isFinite(recordedDate) &&
        Math.floor(recordedDate / 1000) ===
            Math.floor(
                Date.parse(evidence.publishedAt) / 1000
            ),
        'publication_confirmation_date_mismatch'
    );

    return candidate;
}
