// backend/lib/marketCore.js
// Core market logic for reviewer–journal matching

import { createProposalAndSendEmails } from "./proposalEngine.js";

/**
 * Run matching for the segment associated with this journal,
 * then return a summary of the remaining market.
 *
 * Segment = (class_code, division_code) taken from:
 *   - journal_market_asks for this journal if present;
 *   - otherwise journal_terms for this journal.
 *
 * IMPORTANT: This is a *local* clearing pass for that segment,
 * not a full global exchange engine.
 *
 * @param {import("mysql2").Pool | import("mysql2/promise").Pool} db
 * @param {number} journalId
 * @param {{ sendMail?: Function, BASE_URL?: string }} deps
 * @returns {Promise<{
 *   ok: true,
 *   journalId: number,
 *   segmentClass: string | null,
 *   segmentDiv: string | null,
 *   lowestAsk: number | null,
 *   highestBid: number | null,
 *   journalInMoney: boolean
 * }>}
 */

// Always give ourselves a promise-style interface
function getPromiseDb(db) {
  if (db && typeof db.promise === "function") {
    return db.promise();
  }
  return db;
}

// Internal helper: clear all possible trades in a given segment.
// segmentClass + segmentDiv are the (class_code, division_code) pair.
async function clearSegment(db, segmentClass, segmentDiv, deps = {}) {
  if (!segmentClass || !segmentDiv) return;

  const conn = getPromiseDb(db);
  const { sendMail, BASE_URL } = deps;

  while (true) {
    // 1. Find lowest ask in this segment
    const [lowestAskRows] = await conn.query(
      `
      SELECT id, journal_id, percent_to_journal
      FROM journal_market_asks
      WHERE class_code = ? AND division_code = ?
      ORDER BY percent_to_journal ASC, created_at ASC
      LIMIT 1
      `,
      [segmentClass, segmentDiv]
    );

    // 2. Find highest bid in this segment
    const [highestBidRows] = await conn.query(
      `
      SELECT id, reviewer_id, percent_to_journal
      FROM reviewer_market_bids
      WHERE class_code = ? AND division_code = ?
      ORDER BY percent_to_journal DESC, created_at ASC
      LIMIT 1
      `,
      [segmentClass, segmentDiv]
    );

    if (lowestAskRows.length === 0 || highestBidRows.length === 0) {
      // no more trades possible
      break;
    }

    const lowestAskRow = lowestAskRows[0];
    const highestBidRow = highestBidRows[0];

    const lowestAskPct = Number(lowestAskRow.percent_to_journal);
    const highestBidPct = Number(highestBidRow.percent_to_journal);

    if (lowestAskPct <= highestBidPct) {
      const settlementPct = lowestAskPct;

      // 3. Insert into reviewer_journal_blacklist as pending
      const [insertResult] = await conn.query(
        `
        INSERT INTO reviewer_journal_blacklist (
          reviewer_id,
          journal_id,
          agreed_percent,
          status,
          proposal_expires_at,
          created_by,
          status_reason,
          created_at
        )
        VALUES (
          ?,                -- reviewer_id
          ?,                -- journal_id
          ?,                -- agreed_percent
          'pending',        -- status
          DATE_ADD(NOW(), INTERVAL 1 DAY), -- proposal_expires_at
          'system',         -- created_by
          NULL,             -- status_reason
          NOW()             -- created_at
        )
        `,
        [
          highestBidRow.reviewer_id,
          lowestAskRow.journal_id,
          settlementPct,
        ]
      );

      const proposalId = insertResult.insertId;

      // 4. Generate tokens + send emails (if sendMail is provided)
      await createProposalAndSendEmails(conn, {
        proposalId,
        reviewerId:   highestBidRow.reviewer_id,
        journalId:    lowestAskRow.journal_id,
        agreedPercent: settlementPct,
        sendMail,
        BASE_URL,
      });

      // 5. Remove filled orders from order books
      await conn.query(
        `DELETE FROM journal_market_asks WHERE id = ?`,
        [lowestAskRow.id]
      );
      await conn.query(
        `DELETE FROM reviewer_market_bids WHERE id = ?`,
        [highestBidRow.id]
      );

      // loop again to see if more trades are possible
      continue;
    } else {
      // best bid below best ask -> no further trades
      break;
    }
  }
}

export async function runJournalMarketSummary(db, journalId, deps = {}) {
  const conn = getPromiseDb(db);

  let segmentClass = null;
  let segmentDiv = null;

  // 1. Determine segment for this journal
  const [askRowsForJournal] = await conn.query(
    `
    SELECT class_code, division_code
    FROM journal_market_asks
    WHERE journal_id = ?
    LIMIT 1
    `,
    [journalId]
  );

  if (askRowsForJournal.length > 0) {
    segmentClass = askRowsForJournal[0].class_code;
    segmentDiv   = askRowsForJournal[0].division_code;
  } else {
    const [termRows] = await conn.query(
      `
      SELECT class_code, division_code
      FROM journal_terms
      WHERE journal_id = ?
      LIMIT 1
      `,
      [journalId]
    );

    if (termRows.length === 0) {
      // Journal has no terms, nothing to do
      return {
        ok: true,
        journalId,
        segmentClass: null,
        segmentDiv: null,
        lowestAsk: null,
        highestBid: null,
        journalInMoney: false,
      };
    }

    segmentClass = termRows[0].class_code;
    segmentDiv   = termRows[0].division_code;
  }

  // 2. Clear trades in this segment (will create proposals + emails)
  await clearSegment(conn, segmentClass, segmentDiv, deps);

  // 3. Snapshot *after* clearing
  const [lowestAskRows2] = await conn.query(
    `
    SELECT journal_id, percent_to_journal
    FROM journal_market_asks
    WHERE class_code = ? AND division_code = ?
    ORDER BY percent_to_journal ASC, created_at ASC
    LIMIT 1
    `,
    [segmentClass, segmentDiv]
  );
  const lowestAskRow2 = lowestAskRows2[0] || null;

  const [highestBidRows2] = await conn.query(
    `
    SELECT reviewer_id, percent_to_journal
    FROM reviewer_market_bids
    WHERE class_code = ? AND division_code = ?
    ORDER BY percent_to_journal DESC, created_at ASC
    LIMIT 1
    `,
    [segmentClass, segmentDiv]
  );
  const highestBidRow2 = highestBidRows2[0] || null;

  const lowestAsk =
    lowestAskRow2 != null ? Number(lowestAskRow2.percent_to_journal) : null;
  const highestBid =
    highestBidRow2 != null ? Number(highestBidRow2.percent_to_journal) : null;

  const journalInMoney =
    !!lowestAskRow2 && lowestAskRow2.journal_id === journalId;

  return {
    ok: true,
    journalId,
    segmentClass,
    segmentDiv,
    lowestAsk,
    highestBid,
    journalInMoney,
  };
}

// Allow non-journal actors (reviewer side) to clear a whole segment
export async function clearSegmentForCodes(db, classCode, divisionCode, deps = {}) {
  if (!classCode || !divisionCode) return;
  const conn = getPromiseDb(db);
  await clearSegment(conn, classCode, divisionCode, deps);
}
