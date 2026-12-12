// backend/lib/proposalEngine.js

import {
  normalizeClassification
} from "./services/journal-classification.js";
import {
  buildReviewerProposalEmail,
  reviewerJournalProposalPolicy,
  formatProposalStatistics
} from "./emailTemplates.js";

/**
 * Read committed proposal tokens and notify reviewer and journal.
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


async function loadProposalStatistics(db, party, id) {
  if (!["reviewer", "journal"].includes(party)) {
    throw new Error("invalid_statistics_party");
  }

  const column = party === "reviewer"
    ? "reviewer_id" : "journal_id";

  const [rows] = await db.query(`
    SELECT
      COUNT(*) AS total_proposals,
      SUM(CASE WHEN status = 'active'
        AND released_at IS NULL
        THEN 1 ELSE 0 END) AS active_matches,
      SUM(CASE WHEN status = 'blacklisted'
        AND status_reason IN ('R_rejected', 'J_rejected')
        THEN 1 ELSE 0 END) AS proposals_rejected,
      SUM(CASE WHEN status = 'blacklisted'
        AND status_reason = 'proposal_expired'
        THEN 1 ELSE 0 END) AS proposals_expired,
      SUM(CASE WHEN status = 'blacklisted'
        AND released_at IS NULL
        THEN 1 ELSE 0 END) AS blacklists_initiated,
      MIN(created_at) AS created_at,
      MAX(last_status_at) AS updated_at
    FROM reviewer_journal_blacklist
    WHERE ${column} = ?
  `, [id]);

  const r = rows[0] || {};

  return {
    active_matches: Number(r.active_matches || 0),
    total_proposals: Number(r.total_proposals || 0),
    proposals_rejected: Number(r.proposals_rejected || 0),
    proposals_expired: Number(r.proposals_expired || 0),
    blacklists_initiated: Number(r.blacklists_initiated || 0),
    created_at: r.created_at || "",
    updated_at: r.updated_at || ""
  };
}

export async function createProposalAndSendEmails(db, opts) {
  const {
    proposalId,
    reviewerId,
    journalId,
    sendMail
  } = opts || {};

  if (!proposalId || !reviewerId || !journalId) {
    throw new Error("proposal_identity_required");
  }

  const [proposals] = await db.query(
    `SELECT
       id,
       reviewer_id,
       journal_id,
       agreed_percent,
       classification_json,
       reviewer_accept_token,
       reviewer_reject_token,
       journal_accept_token,
       journal_reject_token
     FROM reviewer_journal_blacklist
     WHERE id = ?
       AND reviewer_id = ?
       AND journal_id = ?
       AND status = 'pending'
       AND released_at IS NULL
       AND proposal_expires_at > NOW()`,
    [proposalId, reviewerId, journalId]
  );

  // A dashboard decision may already have consumed
  // the proposal before notification delivery begins.
  if (!proposals.length) return;

  if (proposals.length !== 1) {
    throw new Error("ambiguous_proposal_identity");
  }

  const proposal = proposals[0];

  const classification = normalizeClassification(
    proposal.classification_json
  );

  const agreedPercent = proposal.agreed_percent;

  if (
    agreedPercent === null ||
    !Number.isFinite(Number(agreedPercent)) ||
    Number(agreedPercent) < 0 ||
    Number(agreedPercent) > 100
  ) {
    throw new Error("invalid_proposal_commission");
  }

  const reviewerAcceptToken = proposal.reviewer_accept_token;
  const reviewerRejectToken = proposal.reviewer_reject_token;
  const journalAcceptToken = proposal.journal_accept_token;
  const journalRejectToken = proposal.journal_reject_token;

  const tokens = [
    reviewerAcceptToken,
    reviewerRejectToken,
    journalAcceptToken,
    journalRejectToken
  ];

  if (
    tokens.some(
      token => typeof token !== "string" ||
               !/^[a-f0-9]{64}$/.test(token)
    ) ||
    new Set(tokens).size !== 4
  ) {
    throw new Error("invalid_persisted_proposal_tokens");
  }

  const sectionText = classification.section_codes.length
    ? classification.section_codes.join(", ")
    : "Entire division";

  const classificationText = [
    `Dewey class: ${classification.class_code}`,
    `Dewey division: ${classification.division_code}`,
    `Dewey sections: ${sectionText}`
  ].join("\n");

  const API_BASE_URL =
    process.env.API_BASE_URL ||
    "https://ar-api.alexandriareview.org";

  const journalAcceptUrl =
    `${API_BASE_URL}/api/proposals/journal/accept?token=${encodeURIComponent(journalAcceptToken)}`;

  const journalRejectUrl =
    `${API_BASE_URL}/api/proposals/journal/reject?token=${encodeURIComponent(journalRejectToken)}`;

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

  const reviewerMarketStats =
    await loadProposalStatistics(db, "reviewer", reviewerId);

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

  const journalContactEmail =
    jourRow.contactEmail || null;

  const stats =
    await loadProposalStatistics(db, "journal", journalId);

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
    classificationText,
    agreedPercent,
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
    await sendMail(
      reviewerEmail,
      subject,
      text
    );
    console.log(
      "[proposalEngine] sent reviewer proposal email",
      { reviewerId, proposalId }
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
    ...formatProposalStatistics(reviewerMarketStats),
    ``,
    `Negotiated contract terms:`,
    classificationText,
    `Agreed percentage of author fee to journal: ${agreedPercent}%.`,
    ``,
    ...reviewerJournalProposalPolicy,
    ``,
    `Please record your decision using the links below:`,
    ``,
    `ACCEPT:`,
    `${journalAcceptUrl}`,
    ``,
    `REJECT:`,
    `${journalRejectUrl}`,
    ``,
    `If you believe this proposal was created in error, please contact Alexandria Review promptly.`,
    ``,
    `Sincerely,`,
    `Alexandria Review`,
  ].join("\n");

  if (journalContactEmail) {
    await sendMail(journalContactEmail, journalEmailSubject, journalEmailBody);
    console.log(
      "[proposalEngine] sent journal proposal email",
      { journalId, proposalId }
    );
  } else {
    console.warn(
      "[proposalEngine] journal contact email missing; no journal email sent",
      { journalId, proposalId }
    );
  }
}
