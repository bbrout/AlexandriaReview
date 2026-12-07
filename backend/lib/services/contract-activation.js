import {
    normalizeAuthorProposalSnapshot,
    selectSnapshotJournal,
    verifySnapshotRelationship
} from './author-proposal-snapshot.js';

import crypto from 'node:crypto';

import {
    ethToWei,
    weiToEth
} from '../settlement/amounts.js';

import {
    createSettlementRepository
} from '../settlement/repository.js';

function require(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

function normalizeId(value) {
    const id = String(value);

    require(
        /^[1-9]\d*$/.test(id),
        'invalid_activation_identity'
    );

    return id;
}

export function calculateReservation({
    balanceEth,
    lockedEth,
    availableEth,
    contractEth
}) {
    const balance = ethToWei(balanceEth);
    const locked = ethToWei(lockedEth);
    const available = ethToWei(availableEth);
    const amount = ethToWei(contractEth);

    require(
        balance >= 0n &&
        locked >= 0n &&
        available >= 0n,
        'invalid_escrow_balance'
    );

    require(
        balance === locked + available,
        'escrow_ledger_inconsistent'
    );

    require(
        amount > 0n,
        'invalid_contract_value'
    );

    require(
        available >= amount,
        'insufficient_author_available_escrow'
    );

    return Object.freeze({
        balanceEth: weiToEth(balance),
        lockedEth: weiToEth(locked + amount),
        availableEth: weiToEth(available - amount),
        contractEth: weiToEth(amount)
    });
}

export function createContractActivationService({
    db,
    loadFinancialTerms,
    repository = createSettlementRepository(db)
}) {
    require(
        typeof loadFinancialTerms === 'function',
        'activation_financial_configuration_required'
    );

    async function activate({
        blacklistId,
        acceptingParty,
        token,
        selectedJournalId = null
    }) {
        const proposalId = normalizeId(blacklistId);

        require(
            ['author', 'reviewer'].includes(acceptingParty),
            'invalid_accepting_party'
        );

        require(
            typeof token === 'string' &&
            token.length > 0 &&
            token.length <= 256,
            'invalid_acceptance_token'
        );

        return repository.withTransaction(async conn => {
            const [identityRows] = await conn.query(`
                SELECT author_id, reviewer_id
                FROM author_reviewer_blacklist
                WHERE id = ?
            `, [proposalId]);

            require(
                identityRows.length === 1,
                'proposal_not_found'
            );

            const authorId = normalizeId(
                identityRows[0].author_id
            );

            // All escrow mutations must serialize
            // on the author row.
            const [authors] = await conn.query(`
                SELECT id, wallet
                FROM authors
                WHERE id = ?
                FOR UPDATE
            `, [authorId]);

            require(
                authors.length === 1,
                'author_not_found'
            );

            const reviewerId = normalizeId(
                identityRows[0].reviewer_id
            );

            const [reviewers] = await conn.query(`
                SELECT id
                FROM reviewers
                WHERE id = ?
                  AND is_active = 1
                FOR UPDATE
            `, [reviewerId]);

            require(
                reviewers.length === 1,
                'reviewer_not_available'
            );

            const [proposals] = await conn.query(`
                SELECT *,
                       (
                           proposal_expires_at IS NOT NULL
                           AND proposal_expires_at > NOW()
                       ) AS proposal_unexpired
                FROM author_reviewer_blacklist
                WHERE id = ?
                FOR UPDATE
            `, [proposalId]);

            const proposal = proposals[0];

            require(
                proposal &&
                String(proposal.author_id) === authorId &&
                String(proposal.reviewer_id) === reviewerId,
                'proposal_identity_mismatch'
            );

            require(
                Number(proposal.is_permanent) === 0,
                'proposal_blacklisted'
            );

            const expectedStatus =
                acceptingParty === 'author'
                    ? 'R_accepted'
                    : 'A_accepted';

            const expectedToken =
                acceptingParty === 'author'
                    ? proposal.author_accept_token
                    : proposal.reviewer_accept_token;

            require(
                proposal.status === expectedStatus,
                'proposal_not_ready_for_activation'
            );

            require(
                expectedToken === token,
                'invalid_acceptance_token'
            );

            require(
                Number(proposal.proposal_unexpired) === 1,
                'proposal_expired'
            );

            const submissionId = normalizeId(
                proposal.submission_id
            );

            const journalId = normalizeId(
                acceptingParty === 'author'
                    ? selectedJournalId
                    : proposal.selected_journal_id
            );

            const [submissions] = await conn.query(`
                SELECT id, class_code,
                       division_code, section_code
                FROM submissions
                WHERE id = ?
                  AND author_id = ?
                FOR UPDATE
            `, [submissionId, authorId]);

            require(
                submissions.length === 1,
                'submission_identity_mismatch'
            );

            const [selections] = await conn.query(`
                SELECT author_id
                FROM author_journal_selections
                WHERE author_id = ?
                  AND submission_id = ?
                  AND ? IN (
                      journal_id1,
                      journal_id2,
                      journal_id3
                  )
                FOR UPDATE
            `, [
                authorId,
                submissionId,
                journalId
            ]);

            require(
                selections.length > 0,
                'journal_not_selected_by_author'
            );

            const [existing] = await conn.query(`
                SELECT id
                FROM author_reviewer_contracts
                WHERE author_id = ?
                  AND reviewer_id = ?
                  AND submission_id = ?
                  AND contract_status IN (
                      'active', 'fulfilled'
                  )
                FOR UPDATE
            `, [
                authorId,
                reviewerId,
                submissionId
            ]);

            require(
                existing.length === 0,
                'review_contract_already_exists'
            );

            const [snapshotRows] = await conn.query(`
                SELECT proposal_snapshot_json
                FROM author_reviewer_blacklist
                WHERE id = ?
                FOR UPDATE
            `, [proposalId]);

            require(
                snapshotRows.length === 1,
                'proposal_snapshot_not_found'
            );

            const snapshot = normalizeAuthorProposalSnapshot(
                snapshotRows[0].proposal_snapshot_json
            );

            const selected = selectSnapshotJournal(
                snapshot, journalId
            );

            const [relationships] = await conn.query(`
                SELECT c.id, c.journal_id,
                       c.agreed_percent,
                       c.categories_json,
                       c.contract_status
                FROM reviewer_journal_contracts c
                JOIN journals j ON j.id = c.journal_id
                WHERE c.reviewer_id = ?
                  AND c.journal_id = ?
                  AND c.id = ?
                  AND c.contract_status = 'active'
                  AND j.status = 'active'
                FOR UPDATE
            `, [
                reviewerId,
                journalId,
                selected.relationship_id
            ]);

            require(
                relationships.length === 1,
                'snapshot_relationship_not_active'
            );

            const relationship = relationships[0];

            verifySnapshotRelationship(
                snapshot,
                journalId,
                relationship,
                submissions[0]
            );

            // Never substitute subsequently edited terms.
            const terms = snapshot;

            const financial = await loadFinancialTerms(
                conn,
                {
                    authorId,
                    reviewerId,
                    journalId,
                    authorWallet: authors[0].wallet
                }
            );

            const [ledgerRows] = await conn.query(`
                SELECT
                    running_balance_eth,
                    running_locked_eth,
                    running_available_eth
                FROM author_escrow_transactions AS t
                WHERE t.author_id = ?
                ORDER BY t.id DESC
                LIMIT 1
                FOR UPDATE
            `, [authorId]);

            const ledger = ledgerRows[0] || {
                running_balance_eth: '0',
                running_locked_eth: '0',
                running_available_eth: '0'
            };

            const reservation = calculateReservation({
                balanceEth: ledger.running_balance_eth,
                lockedEth: ledger.running_locked_eth,
                availableEth: ledger.running_available_eth,
                contractEth: proposal.agreed_eth
            });

            await conn.query(`
                INSERT INTO author_reviewer_contracts (
                    author_id,
                    reviewer_id,
                    submission_id,
                    selected_journal_id,
                    agreed_eth,
                    contract_status,
                    created_from_blacklist_id,
                    escrow_locked,
                    escrow_locked_at,
                    created_at,
                    updated_at,
                    turnaround_days,
                    max_revisions,
                    activated_at,
                    review_due_at,
                    reviewer_submission_token,
                    reviewer_abstract_token
                ) VALUES (
                    ?, ?, ?, ?, ?,
                    'active', ?, 1,
                    UTC_TIMESTAMP(),
                    UTC_TIMESTAMP(),
                    UTC_TIMESTAMP(),
                    ?, ?,
                    UTC_TIMESTAMP(),
                    DATE_ADD(
                        UTC_TIMESTAMP(),
                        INTERVAL ? DAY
                    ),
                    ?, ?
                )
            `, [
                authorId,
                reviewerId,
                submissionId,
                journalId,
                proposal.agreed_eth,
                proposalId,
                terms.turnaround_days,
                terms.max_revisions,
                terms.turnaround_days,
                crypto.randomBytes(32).toString('hex'),
                crypto.randomBytes(32).toString('hex')
            ]);

            const [[inserted]] = await conn.query(`
                SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id
            `);

            const contractId = normalizeId(inserted.id);

            await conn.query(`
                INSERT INTO author_escrow_transactions (
                    author_id,
                    created_by,
                    transaction_type,
                    source_table,
                    source_id,
                    debit_eth,
                    credit_eth,
                    gross_eth,
                    gas_eth,
                    lock_delta_eth,
                    running_balance_eth,
                    running_locked_eth,
                    running_available_eth,
                    notes
                ) VALUES (
                    ?, 'system', 'contract_lock',
                    'author_reviewer_contracts', ?,
                    0, 0, ?, 0, ?, ?, ?, ?, ?
                )
            `, [
                authorId,
                contractId,
                reservation.contractEth,
                reservation.contractEth,
                reservation.balanceEth,
                reservation.lockedEth,
                reservation.availableEth,
                'Contract #' + contractId +
                    ' activated; escrow reserved.'
            ]);

            const obligation =
                await repository.insertObligation(conn, {
                    chainId: financial.chainId,
                    escrowAddress: financial.escrowAddress,
                    reviewerWallet: financial.reviewerWallet,
                    journalWallet: financial.journalWallet,
                    arWallet: financial.arWallet,
                    arFeeEth: financial.arFeeEth,
                    contractId,
                    reviewerJournalContractId:
                        String(relationship.id),
                    authorId,
                    reviewerId,
                    journalId,
                    authorWallet: authors[0].wallet,
                    termsSource: 'contract_activation',
                    contractEth: proposal.agreed_eth,
                    journalPercent:
                        relationship.agreed_percent
                });

            const [updated] = await conn.query(`
                UPDATE author_reviewer_blacklist
                SET status = 'active',
                    status_reason = 'both_accepted',
                    selected_journal_id = ?,
                    last_status_at = UTC_TIMESTAMP(),
                    author_accept_token = NULL,
                    author_reject_token = NULL,
                    reviewer_accept_token = NULL,
                    reviewer_reject_token = NULL
                WHERE id = ?
                  AND status = ?
            `, [
                journalId,
                proposalId,
                expectedStatus
            ]);

            require(
                updated.affectedRows === 1,
                'proposal_activation_conflict'
            );

            return Object.freeze({
                contractId,
                obligationId: obligation.obligationId,
                reservation
            });
        });
    }

    return Object.freeze({ activate });
}
