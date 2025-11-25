// backend/lib/marketCore.js
// Core market logic for reviewer–journal matching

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
 * @param {import('mysql2/promise').Pool} db
 * @param {number} journalId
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
export async function runJournalMarketSummary(db, journalId) {
  // -------------------------------
  // 1. Determine this journal's segment
  // -------------------------------
  let segmentClass = null;
  let segmentDiv = null;

  // First try its current market ask (if it's already in the market)
  const [askRowsForJournal] = await db.query(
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
    segmentDiv = askRowsForJournal[0].division_code;
  } else {
    // Otherwise, fall back to journal_terms (its "natural" segment)
    const [termRows] = await db.query(
      `
      SELECT class_code, division_code
      FROM journal_terms
      WHERE journal_id = ?
      LIMIT 1
      `,
      [journalId]
    );

    if (termRows.length === 0) {
      // No classification at all: we can't define a segment.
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
    segmentDiv = termRows[0].division_code;
  }

  // -------------------------------
  // 2. CLEARING LOOP (your LABEL1)
  // -------------------------------
  // All possible trades for this (class_code, division_code) segment
  // must be processed before we show the market snapshot.

  // We run this in a simple loop. For now we rely on the fact that
  // each trade deletes one ask and one bid, so the loop always terminates.
  /* LABEL1 equivalent */
  // NOTE: we deliberately do NOT short-circuit on "no ask for this journal"
  //      because the segment may still have other journals and bids.

  while (true) {
    // Find lowest ask in this segment by percent, then by earliest created_at
    const [lowestAskRows] = await db.query(
      `
      SELECT id, journal_id, percent_to_journal
      FROM journal_market_asks
      WHERE class_code = ? AND division_code = ?
      ORDER BY percent_to_journal ASC, created_at ASC
      LIMIT 1
      `,
      [segmentClass, segmentDiv]
    );

    // Find highest bid in this segment by percent, then by earliest created_at
    const [highestBidRows] = await db.query(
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
      // No more possible trades in this segment
      break;
    }

    const lowestAskRow = lowestAskRows[0];
    const highestBidRow = highestBidRows[0];

    const lowestAskPct = Number(lowestAskRow.percent_to_journal);
    const highestBidPct = Number(highestBidRow.percent_to_journal);

    // Your rule: if lowest ask <= highest bid, we have a trade.
    if (lowestAskPct <= highestBidPct) {
      const settlementPct = lowestAskPct;

      // Settlement: record the pair into the blacklist/pair table as pending.
      // Assumes reviewer_journal_blacklist has:
      //   reviewer_id, journal_id, percent_to_journal, status, created_at
      // Settlement: record the pair into the blacklist/pair table as pending.
      // NOTE: this matches your schema exactly:
      // agreed_percent, proposal_expires_at, created_by, status, created_at
      await db.query(
        `
        INSERT INTO reviewer_journal_blacklist
          (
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
          DATE_ADD(NOW(), INTERVAL 1 DAY), -- proposal_expires_at (24h deadline)
          'system',         -- created_by (matching your enum)
          NULL,             -- status_reason
          NOW()             -- created_at
        )
        `,
        [
          highestBidRow.reviewer_id,
          lowestAskRow.journal_id,
          lowestAskPct, // settlement percent = lowest ask
        ]
      );


      // Remove the ask and bid from the market tables
      await db.query(
        `DELETE FROM journal_market_asks WHERE id = ?`,
        [lowestAskRow.id]
      );
      await db.query(
        `DELETE FROM reviewer_market_bids WHERE id = ?`,
        [highestBidRow.id]
      );

      // GOTO LABEL1: loop continues to see if more trades exist
      continue;
    } else {
      // No crossing; best bid is below best ask. Market is cleared.
      break;
    }
  }

  // -------------------------------
  // 3. After clearing, compute snapshot for this segment
  // -------------------------------

  // Lowest ask now in the segment (if any)
  const [lowestAskRows2] = await db.query(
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

  // Highest bid now in the segment (if any)
  const [highestBidRows2] = await db.query(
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
    lowestAskRow2 != null
      ? Number(lowestAskRow2.percent_to_journal)
      : null;
  const highestBid =
    highestBidRow2 != null
      ? Number(highestBidRow2.percent_to_journal)
      : null;

  // "In the money" = this journal is the one with the best ask in this segment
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
