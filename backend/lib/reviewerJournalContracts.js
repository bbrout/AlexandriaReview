import {
    normalizeClassification,
    classificationKey
} from './services/journal-classification.js';

export async function ensureContractFromBlacklist(
    conn,
    blacklistId
) {
    const [rows] = await conn.query(
        `SELECT
            reviewer_id,
            journal_id,
            agreed_percent,
            classification_json
         FROM reviewer_journal_blacklist
         WHERE id = ?
           AND status = 'active'
           AND released_at IS NULL
         FOR UPDATE`,
        [blacklistId]
    );

    if (rows.length !== 1) {
        throw new Error(
            'active_journal_proposal_not_found'
        );
    }

    const proposal = rows[0];

    const classification = normalizeClassification(
        proposal.classification_json
    );

    const [existing] = await conn.query(
        `SELECT
            id,
            reviewer_id,
            journal_id,
            agreed_percent,
            contract_status,
            categories_json
         FROM reviewer_journal_contracts
         WHERE created_from_blacklist_id = ?
         FOR UPDATE`,
        [blacklistId]
    );

    if (existing.length) {
        const contract = existing[0];

        if (
            existing.length !== 1 ||
            contract.contract_status !== 'active' ||
            String(contract.reviewer_id) !==
                String(proposal.reviewer_id) ||
            String(contract.journal_id) !==
                String(proposal.journal_id) ||
            Number(contract.agreed_percent) !==
                Number(proposal.agreed_percent) ||
            classificationKey(contract.categories_json) !==
                classificationKey(classification)
        ) {
            throw new Error(
                'journal_contract_identity_mismatch'
            );
        }

        return contract.id;
    }

    const payload = {
        ...classification,
        source: 'matched_market_proposal'
    };

    const [result] = await conn.query(
        `INSERT INTO reviewer_journal_contracts (
            reviewer_id,
            journal_id,
            agreed_percent,
            categories_json,
            contract_status,
            created_from_blacklist_id
         )
         VALUES (?, ?, ?, ?, 'active', ?)`,
        [
            proposal.reviewer_id,
            proposal.journal_id,
            proposal.agreed_percent,
            JSON.stringify(payload),
            blacklistId
        ]
    );

    if (result.affectedRows !== 1) {
        throw new Error(
            'journal_contract_creation_failed'
        );
    }

    return result.insertId;
}
