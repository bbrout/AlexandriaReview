import {
    buildJournalMarketView
} from "./services/journal-market-view.js";

import crypto from "node:crypto";
// backend/lib/marketCore.js
// Core market logic for reviewer–journal matching

import { createProposalAndSendEmails } from "./proposalEngine.js";
import {
    evaluateJournalMarketPair
} from "./services/journal-market-eligibility.js";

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
  const pool = getPromiseDb(db);
  const { sendMail, BASE_URL } = deps;

  while (true) {
    // Preserve existing price-time priority.
    const [candidates] = await pool.query(`
      SELECT
        j.id AS ask_id,
        r.id AS bid_id,
        j.journal_id,
        r.reviewer_id
      FROM journal_market_asks j
      JOIN reviewer_market_bids r
        ON r.percent_to_journal >= j.percent_to_journal
      JOIN journals jo ON jo.id = j.journal_id
      WHERE jo.status IN ('draft', 'active')
      ORDER BY
        j.percent_to_journal ASC,
        j.created_at ASC,
        r.percent_to_journal DESC,
        r.created_at ASC,
        j.id ASC,
        r.id ASC
    `);

    let matched = null;

    for (const candidate of candidates) {
      const conn = await pool.getConnection();
      let transactionOpen = false;
      let commitStarted = false;
      let destroyed = false;

      try {
        await conn.beginTransaction();
        transactionOpen = true;

        // Serialize relationship changes for this reviewer.
        const [reviewers] = await conn.query(
          `SELECT id
           FROM reviewers
           WHERE id = ? AND is_active = 1
           FOR UPDATE`,
          [candidate.reviewer_id]
        );

        if (!reviewers.length) {
          await conn.rollback();
          transactionOpen = false;
          continue;
        }

        // Re-read and lock the actual orders.
        const [bids] = await conn.query(
          `SELECT *
           FROM reviewer_market_bids
           WHERE id = ? AND reviewer_id = ?
           FOR UPDATE`,
          [candidate.bid_id, candidate.reviewer_id]
        );

        const [asks] = await conn.query(
          `SELECT *
           FROM journal_market_asks
           WHERE id = ? AND journal_id = ?
           FOR UPDATE`,
          [candidate.ask_id, candidate.journal_id]
        );

        if (!bids.length || !asks.length) {
          await conn.rollback();
          transactionOpen = false;
          continue;
        }

        const bid = bids[0];
        const ask = asks[0];

        const [journals] = await conn.query(
          `SELECT id
           FROM journals
           WHERE id = ?
             AND status IN ('draft', 'active')
           FOR UPDATE`,
          [ask.journal_id]
        );

        if (
          !journals.length ||
          Number(bid.percent_to_journal) <
            Number(ask.percent_to_journal)
        ) {
          await conn.rollback();
          transactionOpen = false;
          continue;
        }

        // Load existing contracts and outstanding proposals.
        const [relationships] = await conn.query(
          `SELECT
             reviewer_id,
             journal_id,
             status,
             released_at,
             classification_json
           FROM reviewer_journal_blacklist
           WHERE reviewer_id = ?
             AND journal_id = ?
             AND released_at IS NULL
           FOR UPDATE`,
          [bid.reviewer_id, ask.journal_id]
        );

        const eligibility = evaluateJournalMarketPair(
          bid,
          ask,
          relationships
        );

        if (!eligibility.eligible) {
          await conn.rollback();
          transactionOpen = false;
          continue;
        }

        // Freeze classification, price and decision tokens
        // in the same transaction as order removal.
        const tokens = Array.from(
          { length: 4 },
          () => crypto.randomBytes(32).toString("hex")
        );

        const [insert] = await conn.query(
          `INSERT INTO reviewer_journal_blacklist (
             reviewer_id,
             journal_id,
             agreed_percent,
             classification_json,
             status,
             proposal_expires_at,
             created_by,
             status_reason,
             reviewer_accept_token,
             reviewer_reject_token,
             journal_accept_token,
             journal_reject_token,
             created_at
           )
           VALUES (
             ?, ?, ?, ?, 'pending',
             DATE_ADD(NOW(), INTERVAL 1 DAY),
             'system', NULL, ?, ?, ?, ?, NOW()
           )`,
          [
            bid.reviewer_id,
            ask.journal_id,
            ask.percent_to_journal,
            JSON.stringify(eligibility.classification),
            ...tokens
          ]
        );

        if (insert.affectedRows !== 1) {
          throw new Error("market_proposal_insert_failed");
        }

        const [removedBid] = await conn.query(
          `DELETE FROM reviewer_market_bids
           WHERE id = ?`,
          [bid.id]
        );

        const [removedAsk] = await conn.query(
          `DELETE FROM journal_market_asks
           WHERE id = ?`,
          [ask.id]
        );

        if (
          removedBid.affectedRows !== 1 ||
          removedAsk.affectedRows !== 1
        ) {
          throw new Error("market_order_removal_failed");
        }

        commitStarted = true;
        await conn.commit();
        transactionOpen = false;

        matched = {
          proposalId: insert.insertId,
          reviewerId: bid.reviewer_id,
          journalId: ask.journal_id,
          agreedPercent: ask.percent_to_journal,
          classification: eligibility.classification
        };

      } catch (err) {
        if (commitStarted) {
          // Do not retry a transaction whose commit is uncertain.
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

      if (matched) break;
    }

    if (!matched) break;

    // External email delivery must not hold database locks.
    try {
      await createProposalAndSendEmails(pool, {
        ...matched,
        sendMail,
        BASE_URL
      });
    } catch (err) {
      console.error(
        "[marketCore] committed proposal notification failed",
        {
          proposalId: matched.proposalId,
          error: err.message
        }
      );
    }
  }
}

export async function loadJournalMarketView(
    db,
    journalId
) {
    const conn = getPromiseDb(db);

    const [asks] = await conn.query(`
        SELECT a.*
        FROM journal_market_asks a
        JOIN journals j ON j.id = a.journal_id
        WHERE j.status IN ('draft', 'active')
    `);

    const actorAsk = asks.find(
        row => String(row.journal_id) === String(journalId)
    ) || null;

    let journal = actorAsk;

    if (!journal) {
        const [terms] = await conn.query(`
            SELECT *
            FROM journal_terms
            WHERE journal_id = ?
            ORDER BY version DESC, id DESC
            LIMIT 1
        `, [journalId]);

        journal = terms.length
            ? { ...terms[0], journal_id: journalId }
            : null;
    }

    if (!journal) {
        return {
            ok: true,
            actorInMarket: false,
            actorAskPct: null,
            lowestAskPct: null,
            highestBidPct: null,
            actorInTheMoney: false,
            segmentClass: null,
            segmentDiv: null
        };
    }

    const [bids] = await conn.query(`
        SELECT b.*
        FROM reviewer_market_bids b
        JOIN reviewers r ON r.id = b.reviewer_id
        WHERE r.is_active = 1
    `);

    const [relationships] = await conn.query(`
        SELECT
            b.reviewer_id,
            b.journal_id,
            b.status,
            b.released_at,
            b.classification_json,
            c.categories_json
        FROM reviewer_journal_blacklist b
        LEFT JOIN reviewer_journal_contracts c
          ON c.created_from_blacklist_id = b.id
        WHERE b.released_at IS NULL
    `);

    return {
        ...buildJournalMarketView({
            journal,
            actorAsk,
            bids,
            asks,
            relationships
        }),
        segmentClass: journal.class_code ?? null,
        segmentDiv: journal.division_code ?? null
    };
}

export async function runJournalMarketSummary(
    db,
    journalId,
    deps = {}
) {
    const conn = getPromiseDb(db);

    await clearSegment(conn, null, null, deps);

    const view = await loadJournalMarketView(
        conn,
        journalId
    );

    return {
        ok: true,
        journalId,
        segmentClass: view.segmentClass,
        segmentDiv: view.segmentDiv,
        lowestAsk: view.lowestAskPct,
        highestBid: view.highestBidPct,
        journalInMoney: view.actorInTheMoney
    };
}

// Allow non-journal actors (reviewer side) to clear a whole segment
export async function clearSegmentForCodes(db, classCode, divisionCode, deps = {}) {
  const conn = getPromiseDb(db);
  await clearSegment(conn, classCode, divisionCode, deps);
}
