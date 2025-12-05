// backend/lib/proposalEngine.js

import crypto from "crypto";
import { buildReviewerProposalEmail } from "./emailTemplates.js";

/**
 * Create tokens for a proposal and send emails to reviewer + journal.
 *
 * @param {import('mysql2/promise').Pool} db
 * @param {{
 *   proposalId: number,
 *   reviewerId: number,
 *   journalId: number,
 *   agreedPercent: number,
 *   BASE_URL?: string,
 *   sendMail?: (to: string, subject: string, text: string) => Promise<void>,
 * }} opts
 */
// backend/lib/proposalEngine.js

export async function createProposalAndSendEmails(db, opts) {
  const {
    proposalId: maybeProposalId,
    reviewerId,
    journalId,
    agreedPercent,
    BASE_URL,
    sendMail,
  } = opts || {};

  if (!reviewerId || !journalId) {
    console.warn("[proposalEngine] missing reviewerId/journalId; skipping", opts);
    return;
  }

  let proposalId = maybeProposalId || null;

  // If no proposalId was passed, find the most recent pending proposal
  if (!proposalId) {
    const [rows] = await db.query(
      `
        SELECT id
        FROM reviewer_journal_blacklist
        WHERE reviewer_id = ?
          AND journal_id  = ?
          AND status      = 'pending'
        ORDER BY created_at DESC
        LIMIT 1
      `,
      [reviewerId, journalId]
    );

    if (!rows.length) {
      console.warn(
        "[proposalEngine] no pending proposal found for reviewer/journal; nothing to update",
        { reviewerId, journalId }
      );
      return;
    }

    proposalId = rows[0].id;
  }

  const baseUrl = BASE_URL || "https://alexandriareview.org";
  const API_BASE_URL = process.env.API_BASE_URL || "https://ar-api.alexandriareview.org";


  // --- 1. Generate tokens (always) -----------------------------------------
  const reviewerAcceptToken = crypto.randomBytes(32).toString("hex");
  const reviewerRejectToken = crypto.randomBytes(32).toString("hex");
  const journalAcceptToken  = crypto.randomBytes(32).toString("hex");
  const journalRejectToken  = crypto.randomBytes(32).toString("hex");

  const journalAcceptUrl =
    `${API_BASE_URL}/api/proposals/journal/accept?token=${encodeURIComponent(journalAcceptToken)}`;

  const journalRejectUrl =
    `${API_BASE_URL}/api/proposals/journal/reject?token=${encodeURIComponent(journalRejectToken)}`;

  // Store tokens on the proposal row
  await db.query(
    `
      UPDATE reviewer_journal_blacklist
      SET
        reviewer_accept_token = ?,
        reviewer_reject_token = ?,
        journal_accept_token  = ?,
        journal_reject_token  = ?
      WHERE id = ?
    `,
    [
      reviewerAcceptToken,
      reviewerRejectToken,
      journalAcceptToken,
      journalRejectToken,
      proposalId,
    ]
  );

  // --- 2. Look up reviewer + journal info ----------------------------------

  const [revRows] = await db.query(
    `
        SELECT
          nickname AS name,
          email,
          orcid_id AS orcidId
        FROM reviewers
        WHERE id = ?
        LIMIT 1
      `,
    [reviewerId]
  );

  const reviewerRow   = revRows[0] || {};
  const reviewerName  = reviewerRow.name || "Reviewer";
  const reviewerEmail = reviewerRow.email || null;
  const orcidId       = reviewerRow.orcidId || null;
  const orcidUrl      = orcidId ? `https://orcid.org/${orcidId}` : null;

  // --- 2b. Reviewer market stats ---------------------------------------------
  const [rmRows] = await db.query(
    `
      SELECT
        active_matches,
        total_proposals,
        proposals_rejected,
        proposals_expired,
        blacklists_initiated,
        created_at,
        updated_at
      FROM reviewer_market_stats
      WHERE reviewer_id = ?
      LIMIT 1
    `,
    [reviewerId]
  );

  const r = rmRows[0] || {};
  const reviewerMarketStats = {
    active_matches:       Number(r.active_matches || 0),
    total_proposals:      Number(r.total_proposals || 0),
    proposals_rejected:   Number(r.proposals_rejected || 0),
    proposals_expired:    Number(r.proposals_expired || 0),
    blacklists_initiated: Number(r.blacklists_initiated || 0),
    created_at:           r.created_at || "",
    updated_at:           r.updated_at || "",
  };

  const [jourRows] = await db.query(
    `
      SELECT name AS journalName, 
         ojs_base_url AS journalUrl, 
         COALESCE(ojs_contact_email, contact_email) AS contactEmail
      FROM journals
      WHERE id = ?
      LIMIT 1
    `,
    [journalId]
  );

  const jourRow      = jourRows[0] || {};
  const journalName  = jourRow.journalName || "Journal";
  const journalUrl   = jourRow.journalUrl || "";

  console.log("[proposalEngine:debug] jourRow for journal", journalId, jourRow);

  const journalContactEmail = jourRow.contactEmail || null;
  console.log(
    "[proposalEngine:debug] computed journalContactEmail",
    { journalId, journalContactEmail }
  );



  // --- 3. Compute simple stats for this journal ----------------------------
  const [statRows] = await db.query(
    `
      SELECT
        COUNT(*) AS total_proposals,
        SUM(CASE WHEN status = 'active'     THEN 1 ELSE 0 END) AS active_matches,
        SUM(CASE WHEN status = 'blacklisted' THEN 1 ELSE 0 END) AS blacklists_initiated,
        MIN(created_at) AS created_at,
        MAX(created_at) AS updated_at
      FROM reviewer_journal_blacklist
      WHERE journal_id = ?
    `,
    [journalId]
  );

  const s = statRows[0] || {};
  const stats = {
    active_matches:        Number(s.active_matches || 0),
    total_proposals:       Number(s.total_proposals || 0),
    proposals_rejected:    Number(s.blacklists_initiated || 0),
    proposals_expired:     0, // sweeper later
    blacklists_initiated:  Number(s.blacklists_initiated || 0),
    created_at:            s.created_at || "",
    updated_at:            s.updated_at || "",
  };

  // --- 4. Build URLs for reviewer email ------------------------------------
  const reviewerAcceptUrl =
    `${API_BASE_URL}/api/proposals/reviewer/accept?token=${encodeURIComponent(reviewerAcceptToken)}`;

  const reviewerRejectUrl =
    `${API_BASE_URL}/api/proposals/reviewer/reject?token=${encodeURIComponent(reviewerRejectToken)}`;

  const { subject, text } = buildReviewerProposalEmail({
    reviewerName,
    journalName,
    journalUrl,
    stats,
    acceptUrl: reviewerAcceptUrl,
    rejectUrl: reviewerRejectUrl,
  });

  // --- 5. If we don’t have sendMail yet, stop after tokens are saved -------
  if (typeof sendMail !== "function") {
    console.warn(
      "[proposalEngine] sendMail not provided; tokens persisted, skipping emails",
      { reviewerId, journalId, proposalId }
    );
    return;
  }

  // --- 6. Send reviewer email ----------------------------------------------
  if (reviewerEmail) {
    await sendMail(reviewerEmail, subject, text);
    console.log(
      "[proposalEngine] sent reviewer proposal email",
      { reviewerId, reviewerEmail, proposalId }
    );
  } else {
    console.warn(
      "[proposalEngine] reviewer email missing; cannot send proposal email",
      { reviewerId, proposalId }
    );
  }

  // --- 7. Journal email ----------------------------------------------------
  const journalEmailSubject =
    `Alexandria Review – Proposal created with reviewer ${reviewerName}`;

  const journalEmailBody = [
    `Dear ${journalName},`,
    ``,
    `A contract proposal has been created with reviewer "${reviewerName}" on Alexandria Review.`,
    ``,
    // ORCID
    orcidUrl
      ? `Reviewer ORCID: ${orcidUrl}`
      : `Reviewer ORCID: (not provided)`,
    ``,
    `Reviewer market history on Alexandria Review:`,
    `  • Active matches:       ${reviewerMarketStats.active_matches}`,
    `  • Total proposals:      ${reviewerMarketStats.total_proposals}`,
    `  • Proposals rejected:   ${reviewerMarketStats.proposals_rejected}`,
    `  • Proposals expired:    ${reviewerMarketStats.proposals_expired}`,
    `  • Blacklists initiated: ${reviewerMarketStats.blacklists_initiated}`,
    ``,
    `Agreed percentage of author fee to journal: ${agreedPercent}%.`,
    ``,
    `Within 24 hours, you may accept or reject this proposal using the links below:`,
    ``,
    `ACCEPT:`,
    `${journalAcceptUrl}`,
    ``,
    `REJECT:`,
    `${journalRejectUrl}`,
    ``,
    `If you did not expect this email or believe it was sent in error, you can safely ignore it.`,
    ``,
    `Sincerely,`,
    `Alexandria Review`,
  ].join("\n");

  if (journalContactEmail) {
    await sendMail(journalContactEmail, journalEmailSubject, journalEmailBody);
    console.log(
      "[proposalEngine] sent journal proposal email",
      { journalId, journalContactEmail, proposalId }
    );
  } else {
    console.warn(
      "[proposalEngine] journal contact email missing; no journal email sent",
      { journalId, proposalId }
    );
  }
}
