import {
    ensureContractFromBlacklist
} from '../reviewerJournalContracts.js';

import {
    normalizeClassification,
    classificationsOverlap
} from './journal-classification.js';

export function proposalTransition(status, role, accepted) {
    if (!['reviewer', 'journal'].includes(role)) {
        throw new Error('invalid_proposal_role');
    }

    if (typeof accepted !== 'boolean') {
        throw new Error('invalid_proposal_decision');
    }

    const own = role === 'reviewer'
        ? 'R_accepted' : 'J_accepted';

    const other = role === 'reviewer'
        ? 'J_accepted' : 'R_accepted';

    if (['active', 'blacklisted', own].includes(status)) {
        return status;
    }

    if (!['pending', other].includes(status)) {
        throw new Error('invalid_proposal_status');
    }

    if (!accepted) return 'blacklisted';

    return status === other ? 'active' : own;
}

export async function decideJournalProposal(pool, {
    proposalId,
    role,
    accepted,
    reviewerId = null,
    libraryId = null,
    journalId = null,
    token = null
}) {
    if (!['reviewer', 'journal'].includes(role)) {
        throw new Error('invalid_proposal_role');
    }

    if (typeof accepted !== 'boolean') {
        throw new Error('invalid_proposal_decision');
    }

    const tokenColumn = `${role}_${accepted ? 'accept' : 'reject'}_token`;

    let predicate;
    let params;

    if (token !== null) {
        if (typeof token !== 'string' || !token.trim()) {
            throw new Error('invalid_proposal_token');
        }

        predicate = `b.${tokenColumn} = ?`;
        params = [token];

    } else if (role === 'reviewer' &&
               reviewerId && proposalId) {

        predicate = 'b.id = ? AND b.reviewer_id = ?';
        params = [proposalId, reviewerId];

    } else if (role === 'journal' &&
               journalId && libraryId && proposalId) {

        predicate = `b.id = ?
                     AND b.journal_id = ?
                     AND j.library_id = ?`;

        params = [proposalId, journalId, libraryId];

    } else {
        throw new Error('proposal_authorization_required');
    }

    const select = `
        SELECT b.*,
               (b.proposal_expires_at > NOW()) AS unexpired
        FROM reviewer_journal_blacklist b
        JOIN journals j ON j.id = b.journal_id
        WHERE ${predicate}
          AND b.released_at IS NULL
    `;

    const [initial] = await pool.query(select, params);

    if (initial.length !== 1) {
        throw new Error('proposal_not_found');
    }

    const conn = await pool.getConnection();

    let transactionOpen = false;
    let commitStarted = false;
    let destroyed = false;

    try {
        await conn.beginTransaction();
        transactionOpen = true;

        // Same reviewer lock used by market matching.
        const [reviewers] = await conn.query(
            `SELECT id FROM reviewers
             WHERE id = ? FOR UPDATE`,
            [initial[0].reviewer_id]
        );

        if (reviewers.length !== 1) {
            throw new Error('reviewer_not_found');
        }

        // Revalidate authorization and state after locking.
        const [rows] = await conn.query(
            select + ' FOR UPDATE',
            params
        );

        if (
            rows.length !== 1 ||
            String(rows[0].id) !== String(initial[0].id) ||
            String(rows[0].reviewer_id) !==
                String(initial[0].reviewer_id)
        ) {
            throw new Error('proposal_not_found');
        }

        const row = rows[0];

        const next = proposalTransition(
            row.status,
            role,
            accepted
        );

        if (next === row.status) {
            await conn.rollback();
            transactionOpen = false;

            return {
                proposalId: row.id,
                status: row.status,
                status_reason: row.status_reason,
                changed: false
            };
        }

        if (Number(row.unexpired) !== 1) {
            throw new Error('proposal_expired');
        }

        const classification =
            normalizeClassification(row.classification_json);

        {
            const [blocked] = await conn.query(
                `SELECT id
                 FROM reviewer_journal_blacklist
                 WHERE reviewer_id = ?
                   AND journal_id = ?
                   AND status = 'blacklisted'
                   AND released_at IS NULL
                 FOR UPDATE`,
                [row.reviewer_id, row.journal_id]
            );

            if (blocked.length) {
                throw new Error('journal_pair_blacklisted');
            }
        }

        if (accepted) {
            const [relationships] = await conn.query(
                `SELECT id, classification_json
                 FROM reviewer_journal_blacklist
                 WHERE reviewer_id = ?
                   AND journal_id = ?
                   AND id <> ?
                   AND released_at IS NULL
                   AND status IN (
                       'pending', 'R_accepted',
                       'J_accepted', 'active'
                   )
                 FOR UPDATE`,
                [row.reviewer_id, row.journal_id, row.id]
            );

            for (const relationship of relationships) {
                const existing = normalizeClassification(
                    relationship.classification_json
                );

                if (classificationsOverlap(
                    classification, existing
                )) {
                    throw new Error(
                        'journal_classification_overlap'
                    );
                }
            }
        }

        const reason = next === 'blacklisted'
            ? (role === 'reviewer'
                ? 'R_rejected' : 'J_rejected')
            : null;

        const final = ['active', 'blacklisted'].includes(next);

        const clearTokens = final
            ? `reviewer_accept_token = NULL,
               reviewer_reject_token = NULL,
               journal_accept_token = NULL,
               journal_reject_token = NULL`
            : `${role}_accept_token = NULL,
               ${role}_reject_token = NULL`;

        const [updated] = await conn.query(
            `UPDATE reviewer_journal_blacklist
             SET status = ?,
                 status_reason = ?,
                 last_status_at = NOW(),
                 ${clearTokens}
             WHERE id = ?
               AND status = ?
               AND released_at IS NULL`,
            [next, reason, row.id, row.status]
        );

        if (updated.affectedRows !== 1) {
            throw new Error('proposal_transition_failed');
        }

        // Rejection blocks future negotiations across
        // every classification. Existing active contracts
        // and their financial obligations remain intact.
        if (next === 'blacklisted') {
            await conn.query(
                `UPDATE reviewer_journal_blacklist
                 SET released_at = NOW(),
                     last_status_at = NOW(),
                     reviewer_accept_token = NULL,
                     reviewer_reject_token = NULL,
                     journal_accept_token = NULL,
                     journal_reject_token = NULL
                 WHERE reviewer_id = ?
                   AND journal_id = ?
                   AND id <> ?
                   AND released_at IS NULL
                   AND status IN (
                       'pending', 'R_accepted', 'J_accepted'
                   )`,
                [row.reviewer_id, row.journal_id, row.id]
            );
        }

        let contractId = null;

        if (next === 'active') {
            contractId = await ensureContractFromBlacklist(
                conn,
                row.id
            );

            await conn.query(
                `UPDATE journals
                 SET status = 'active',
                     updated_at = NOW()
                 WHERE id = ?
                   AND status = 'draft'`,
                [row.journal_id]
            );
        }

        commitStarted = true;
        await conn.commit();
        transactionOpen = false;

        return {
            proposalId: row.id,
            status: next,
            status_reason: reason,
            contractId,
            changed: true
        };

    } catch (err) {
        if (commitStarted) {
            conn.destroy();
            destroyed = true;
            throw err;
        }

        if (transactionOpen) {
            try {
                await conn.rollback();
            } catch (rollbackError) {
                conn.destroy();
                destroyed = true;
                throw rollbackError;
            }
        }

        throw err;

    } finally {
        if (!destroyed) conn.release();
    }
}
