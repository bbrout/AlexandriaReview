import {
    normalizeClassification,
    classificationKey,
    classificationCovers
} from './journal-classification.js';

import {
    manuscriptClassification
} from './author-journal-eligibility.js';

function requireValid(condition, message) {
    if (!condition) throw new Error(message);
}

function identifier(value) {
    const result = String(value ?? '');

    requireValid(
        /^[1-9][0-9]*$/.test(result),
        'invalid_snapshot_identity'
    );

    return result;
}

function integer(value, minimum) {
    requireValid(
        value !== null &&
        value !== undefined &&
        String(value).trim() !== '',
        'invalid_snapshot_review_terms'
    );

    const result = Number(value);

    requireValid(
        Number.isSafeInteger(result) &&
        result >= minimum,
        'invalid_snapshot_review_terms'
    );

    return result;
}

function commission(value) {
    const text = String(value ?? '');

    requireValid(
        /^[0-9]+(?:\.[0-9]{1,2})?$/.test(text),
        'invalid_snapshot_commission'
    );

    const result = Number(text);

    requireValid(
        Number.isFinite(result) &&
        result >= 0 && result <= 100,
        'invalid_snapshot_commission'
    );

    return result.toFixed(2);
}

export function normalizeAuthorProposalSnapshot(input) {
    const data = typeof input === 'string'
        ? JSON.parse(input)
        : input;

    requireValid(
        data && data.version === 1,
        'invalid_proposal_snapshot_version'
    );

    const classification = normalizeClassification(
        data.classification
    );

    requireValid(
        Array.isArray(data.journals) &&
        data.journals.length > 0,
        'missing_snapshot_journals'
    );

    const journalIds = new Set();
    const relationshipIds = new Set();

    const journals = data.journals.map(row => {
        const journalId = identifier(row.journal_id);
        const relationshipId = identifier(
            row.relationship_id
        );

        requireValid(
            !journalIds.has(journalId) &&
            !relationshipIds.has(relationshipId),
            'duplicate_snapshot_relationship'
        );

        journalIds.add(journalId);
        relationshipIds.add(relationshipId);

        const coverage = normalizeClassification(
            row.classification
        );

        requireValid(
            classificationCovers(
                coverage, classification
            ),
            'snapshot_classification_not_covered'
        );

        return Object.freeze({
            journal_id: journalId,
            relationship_id: relationshipId,
            agreed_percent: commission(
                row.agreed_percent
            ),
            classification: coverage
        });
    });

    return Object.freeze({
        version: 1,
        classification,
        turnaround_days: integer(
            data.turnaround_days, 1
        ),
        max_revisions: integer(
            data.max_revisions, 0
        ),
        journals: Object.freeze(journals)
    });
}

export function createAuthorProposalSnapshot(
    bid, ask, relationships
) {
    return normalizeAuthorProposalSnapshot({
        version: 1,
        classification: manuscriptClassification(bid),
        turnaround_days: ask.turnaround_days,
        max_revisions: ask.max_revisions,
        journals: relationships.map(row => ({
            journal_id: row.journal_id,
            relationship_id: row.relationship_id,
            agreed_percent: row.agreed_percent,
            classification: row.categories_json
        }))
    });
}

export function selectSnapshotJournal(
    input, journalId
) {
    const snapshot =
        normalizeAuthorProposalSnapshot(input);

    const selected = snapshot.journals.find(
        row => row.journal_id === identifier(journalId)
    );

    requireValid(
        selected,
        'journal_not_in_proposal_snapshot'
    );

    return selected;
}

export function verifySnapshotRelationship(
    input, journalId, relationship, submission
) {
    const snapshot =
        normalizeAuthorProposalSnapshot(input);

    const selected = selectSnapshotJournal(
        snapshot, journalId
    );

    requireValid(
        classificationKey(snapshot.classification) ===
        classificationKey(
            manuscriptClassification(submission)
        ),
        'proposal_manuscript_classification_changed'
    );

    requireValid(
        relationship &&
        relationship.contract_status === 'active',
        'snapshot_relationship_not_active'
    );

    requireValid(
        identifier(
            relationship.relationship_id ??
            relationship.id
        ) === selected.relationship_id &&
        identifier(relationship.journal_id) ===
            selected.journal_id,
        'snapshot_relationship_identity_changed'
    );

    requireValid(
        commission(relationship.agreed_percent) ===
            selected.agreed_percent,
        'snapshot_commission_changed'
    );

    requireValid(
        classificationKey(
            normalizeClassification(
                relationship.categories_json
            )
        ) === classificationKey(
            selected.classification
        ),
        'snapshot_relationship_classification_changed'
    );

    return {
        snapshot,
        selected
    };
}
