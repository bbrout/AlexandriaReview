// backend/lib/marketCore.js
// Core market logic for reviewer–journal matching

import { createProposalAndSendEmails } from "./proposalEngine.js";
import { subjectsCompatible } from "./subjectCompatibility.js";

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
// Internal helper: clear all possible trades in a given segment.
// segmentClass + segmentDiv are the (class_code, division_code) pair.
async function clearSegment(db, segmentClass, segmentDiv, deps = {}) {
  const conn = getPromiseDb(db);
  const { sendMail, BASE_URL } = deps;

  while (true) {
    // Find the best (ask, bid) pair in this segment:
    //  - same class/division
    //  - bid >= ask
    //  - NO existing row in reviewer_journal_blacklist for that pair
    const [candidateRows] = await conn.query(`
      SELECT
        j.id AS ask_id,
        j.journal_id,
        j.percent_to_journal AS ask_pct,
        j.class_code AS j_class_code,
        j.division_code AS j_division_code,
        j.section_code1 AS j_section_code1,
        j.section_code2 AS j_section_code2,
        j.section_code3 AS j_section_code3,
        j.section_code4 AS j_section_code4,
        j.section_code5 AS j_section_code5,
        r.id AS bid_id,
        r.reviewer_id,
        r.percent_to_journal AS bid_pct,
        r.class_code AS r_class_code,
        r.division_code AS r_division_code,
        r.section_code1 AS r_section_code1,
        r.section_code2 AS r_section_code2,
        r.section_code3 AS r_section_code3,
        r.section_code4 AS r_section_code4,
        r.section_code5 AS r_section_code5
      FROM journal_market_asks j
      JOIN reviewer_market_bids r
        ON r.percent_to_journal >= j.percent_to_journal
      LEFT JOIN reviewer_journal_blacklist b
        ON b.reviewer_id = r.reviewer_id
       AND b.journal_id = j.journal_id
       AND b.released_at IS NULL
      WHERE b.id IS NULL
      ORDER BY
        j.percent_to_journal ASC,
        j.created_at ASC,
        r.percent_to_journal DESC,
        r.created_at ASC
    `);

    const matchRows = candidateRows.filter((row) => {
      const journalSubject = {
        class_code: row.j_class_code,
        division_code: row.j_division_code,
      };
      const reviewerSubject = {
        class_code: row.r_class_code,
        division_code: row.r_division_code,
      };

      for (let i = 1; i <= 5; i++) {
        journalSubject[`section_code${i}`] = row[`j_section_code${i}`];
        reviewerSubject[`section_code${i}`] = row[`r_section_code${i}`];
      }

      return subjectsCompatible(journalSubject, reviewerSubject);
    }).slice(0, 1);

    if (matchRows.length === 0) {
      // No tradable pair left in this segment (either no orders or all allowed
      // pairs are already represented in reviewer_journal_blacklist).
      break;
    }

    const row         = matchRows[0];
    const askId       = row.ask_id;
    const bidId       = row.bid_id;
    const journalId   = row.journal_id;
    const reviewerId  = row.reviewer_id;
    const settlementPct = Number(row.ask_pct); // we clear at the ask side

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
      [ reviewerId, journalId, settlementPct ]
    );

    const proposalId = insertResult.insertId;

    // 4. Generate tokens + send emails (if sendMail is provided)
    await createProposalAndSendEmails(conn, {
      proposalId,
      reviewerId,
      journalId,
      agreedPercent: settlementPct,
      sendMail,
      BASE_URL,
    });

    // 5. Remove *only these* filled orders from the order books.
    //    Other bids/asks for other counterparties stay in the market.
    await conn.query(
      `DELETE FROM journal_market_asks WHERE id = ?`,
      [askId]
    );
    await conn.query(
      `DELETE FROM reviewer_market_bids WHERE id = ?`,
      [bidId]
    );

    // Loop again to see if more trades are possible in this segment.
  }
}

export async function runJournalMarketSummary(db, journalId, deps = {}) {
  const conn = getPromiseDb(db);

  // Clear eligible trades across all Dewey classifications.
  await clearSegment(conn, null, null, deps);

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
    SELECT r.reviewer_id, r.percent_to_journal
    FROM reviewer_market_bids r
    WHERE r.class_code = ? AND r.division_code = ?
      AND NOT EXISTS (
        SELECT 1
        FROM reviewer_journal_blacklist b
        WHERE b.reviewer_id = r.reviewer_id
        AND b.journal_id = ?
        AND b.released_at IS NULL
      )
    ORDER BY r.percent_to_journal DESC, r.created_at ASC
    LIMIT 1
    `,
    [segmentClass, segmentDiv, journalId]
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
  const conn = getPromiseDb(db);
  await clearSegment(conn, classCode, divisionCode, deps);
}
