import {
    createPublicationRepository
} from '../publication/repository.js';

export class ReviewLifecycleError extends Error {
    constructor(code, status = 409) {
        super(code);
        this.name = 'ReviewLifecycleError';
        this.code = code;
        this.status = status;
    }
}

function requireState(condition, code, status = 409) {
    if (!condition) {
        throw new ReviewLifecycleError(code, status);
    }
}

function validId(value) {
    return /^[1-9]\d*$/.test(String(value)) &&
        Number.isSafeInteger(Number(value));
}

export function validateReviewTransition({
    contract,
    events,
    actorRole,
    actorId,
    operation
}) {
    requireState(
        ['author', 'reviewer'].includes(actorRole),
        'invalid_review_actor',
        400
    );

    requireState(
        validId(actorId),
        'invalid_review_actor_id',
        400
    );

    requireState(
        contract &&
        String(contract[actorRole + '_id']) ===
            String(actorId),
        'review_contract_not_found',
        403
    );

    requireState(
        contract.contract_status === 'active',
        'review_contract_not_active'
    );

    requireState(
        Number(contract.escrow_locked) === 1 &&
        contract.settlement_status === 'not_started',
        'review_contract_not_reserved'
    );

    requireState(
        Array.isArray(events),
        'invalid_review_event_history'
    );

    requireState(
        !events.some(event =>
            event.event_type === 'final_review_uploaded'
        ),
        'final_review_already_uploaded'
    );

    requireState(
        contract.review_outcome === null,
        'review_outcome_already_recorded'
    );

    requireState(
        contract.current_revision !== null &&
        contract.current_revision !== undefined &&
        contract.max_revisions !== null &&
        contract.max_revisions !== undefined,
        'invalid_revision_state'
    );

    const currentRevision =
        Number(contract.current_revision);

    const maxRevisions =
        Number(contract.max_revisions);

    requireState(
        Number.isSafeInteger(currentRevision) &&
        Number.isSafeInteger(maxRevisions) &&
        currentRevision >= 0 &&
        maxRevisions >= currentRevision,
        'invalid_revision_state'
    );

    const latest = events[0] || null;

    const revisionPending =
        latest?.event_type === 'revision_requested';

    if (revisionPending) {
        requireState(
            Number(latest.revision_number) ===
                currentRevision,
            'revision_history_mismatch'
        );
    }

    if (operation === 'request_revision') {
        requireState(
            actorRole === 'reviewer',
            'reviewer_required',
            403
        );

        requireState(
            !revisionPending,
            'revision_already_pending'
        );

        requireState(
            currentRevision < maxRevisions,
            'maximum_revisions_reached'
        );

        return Object.freeze({
            revisionNumber: currentRevision + 1
        });
    }

    if (operation === 'upload_revision') {
        requireState(
            actorRole === 'author',
            'author_required',
            403
        );

        requireState(
            revisionPending,
            'no_pending_revision_request'
        );

        return Object.freeze({
            revisionNumber: currentRevision
        });
    }

    if (operation === 'final_review') {
        requireState(
            actorRole === 'reviewer',
            'reviewer_required',
            403
        );

        requireState(
            !revisionPending,
            'author_revision_outstanding'
        );

        return Object.freeze({
            revisionNumber: currentRevision
        });
    }

    throw new ReviewLifecycleError(
        'invalid_review_operation',
        400
    );
}

export function createReviewLifecycle({
    db,
    repository = createPublicationRepository(db)
}) {
    async function mutate({
        contractId,
        actorRole,
        actorId,
        operation
    }, action) {
        requireState(
            validId(contractId),
            'invalid_contract_id',
            400
        );

        requireState(
            typeof action === 'function',
            'invalid_review_action',
            500
        );

        return repository.withTransaction(
            async connection => {
                const [contracts] =
                    await connection.execute(`
                        SELECT *
                        FROM author_reviewer_contracts
                        WHERE id = ?
                        FOR UPDATE
                    `, [contractId]);

                const contract = contracts[0];

                requireState(
                    contracts.length === 1,
                    'review_contract_not_found',
                    403
                );

                const [events] =
                    await connection.execute(`
                        SELECT
                            id,
                            event_type,
                            revision_number
                        FROM author_reviewer_contract_events
                        WHERE contract_id = ?
                        ORDER BY id DESC
                        FOR UPDATE
                    `, [contractId]);

                const transition =
                    validateReviewTransition({
                        contract,
                        events,
                        actorRole,
                        actorId,
                        operation
                    });

                const [submissions] =
                    await connection.execute(`
                        SELECT *
                        FROM submissions
                        WHERE id = ?
                        FOR UPDATE
                    `, [contract.submission_id]);

                requireState(
                    submissions.length === 1,
                    'review_submission_not_found'
                );

                const submission = submissions[0];

                requireState(
                    String(submission.author_id) ===
                        String(contract.author_id),
                    'review_submission_identity_mismatch'
                );

                requireState(
                    [
                        'uploaded',
                        'submitted',
                        'under_review'
                    ].includes(submission.status),
                    'review_submission_not_mutable'
                );

                const [jobs] =
                    await connection.execute(`
                        SELECT id
                        FROM publication_jobs
                        WHERE contract_id = ?
                        FOR UPDATE
                    `, [contractId]);

                requireState(
                    jobs.length === 0,
                    'publication_job_already_exists'
                );

                return action({
                    connection,
                    contract,
                    submission,
                    events,
                    transition,
                    repository
                });
            }
        );
    }


    async function cleanupRevision({
        contractId,
        authorId,
        supersededFiles,
        removeFile,
        resolvePath
    }) {
        requireState(
            validId(contractId) && validId(authorId),
            'invalid_revision_cleanup_identity'
        );

        requireState(
            Array.isArray(supersededFiles) &&
            supersededFiles.length <= 2 &&
            typeof removeFile === 'function' &&
            typeof resolvePath === 'function',
            'invalid_revision_cleanup_request'
        );

        return repository.withTransaction(
            async connection => {
                const [contracts] =
                    await connection.execute(`
                        SELECT id, author_id, submission_id
                        FROM author_reviewer_contracts
                        WHERE id = ?
                        FOR UPDATE
                    `, [contractId]);

                requireState(
                    contracts.length === 1 &&
                    String(contracts[0].author_id) ===
                        String(authorId),
                    'revision_cleanup_contract_mismatch'
                );

                const [submissions] =
                    await connection.execute(`
                        SELECT *
                        FROM submissions
                        WHERE id = ?
                        FOR UPDATE
                    `, [contracts[0].submission_id]);

                requireState(
                    submissions.length === 1 &&
                    String(submissions[0].author_id) ===
                        String(authorId),
                    'revision_cleanup_submission_mismatch'
                );

                const submission = submissions[0];

                const protectedPaths = Object.entries(
                    submission
                )
                    .filter(([key, value]) =>
                        key.endsWith('_storage_path') &&
                        typeof value === 'string' &&
                        value.length > 0
                    )
                    .map(([, value]) => resolvePath(value));

                const results = [];

                for (const file of supersededFiles) {
                    requireState(
                        ['paper', 'abstract'].includes(file.kind),
                        'invalid_revision_cleanup_kind'
                    );

                    const current = resolvePath(
                        submission[
                            file.kind + '_storage_path'
                        ]
                    );

                    if (current !== file.replacementPath) {
                        results.push({
                            removed: false,
                            deferred: true
                        });

                        continue;
                    }

                    results.push(removeFile({
                        ...file,
                        protectedPaths
                    }));
                }

                return results;
            }
        );
    }

    return Object.freeze({
        mutate,
        cleanupRevision
    });
}
