import {
    normalizeClassification,
    selectJournalRelationship
} from './journal-classification.js';

export function manuscriptClassification(submission) {
    return normalizeClassification({
        class_code: submission.class_code,
        division_code: submission.division_code,
        section_codes: submission.section_code
            ? [submission.section_code]
            : []
    });
}

export function eligibleJournalRelationships(
    relationships, submission
) {
    const subject = manuscriptClassification(submission);
    const groups = new Map();

    for (const row of relationships) {
        if (row.contract_status !== 'active') continue;

        const key = String(row.journal_id);

        if (!groups.has(key)) groups.set(key, []);

        groups.get(key).push(row);
    }

    const eligible = [];

    for (const rows of groups.values()) {
        try {
            eligible.push(
                selectJournalRelationship(rows, subject)
            );
        } catch (err) {
            if (
                err.message !==
                'journal_classification_not_covered'
            ) {
                throw err;
            }
        }
    }

    return eligible;
}

export async function loadEligibleJournalRelationships(
    q, reviewerId, authorId, submissionId,
    { lock = false } = {}
) {
    const rows = await q(
        `SELECT
            rjc.id AS relationship_id,
            rjc.journal_id,
            rjc.reviewer_id,
            rjc.agreed_percent,
            rjc.contract_status,
            rjc.categories_json,
            j.name,
            s.class_code,
            s.division_code,
            s.section_code
         FROM author_journal_selections ajs
         JOIN submissions s
           ON s.id = ajs.submission_id
          AND s.author_id = ajs.author_id
         JOIN reviewer_journal_contracts rjc
           ON rjc.journal_id IN (
               ajs.journal_id1,
               ajs.journal_id2,
               ajs.journal_id3
           )
         JOIN journals j ON j.id = rjc.journal_id
         WHERE ajs.author_id = ?
           AND ajs.submission_id = ?
           AND rjc.reviewer_id = ?
           AND rjc.contract_status = 'active'
           AND j.status = 'active'
         ORDER BY j.name, rjc.id
         ${lock ? 'FOR UPDATE' : ''}`,
        [authorId, submissionId, reviewerId]
    );

    if (!rows.length) return [];

    return eligibleJournalRelationships(
        rows, rows[0]
    );
}
