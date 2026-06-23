// backend/routes/proposalsRoutes.js
import express from "express";
import crypto from "crypto";

export default function proposalsRouter(db, deps = {}) {
  const router = express.Router();
  const { sendMail } = deps;

  // Simple promise wrapper around callback-style db.query
  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );

  // Optional: FRONTEND base if we ever want redirects later
  const FRONTEND_BASE =
    process.env.FRONTEND_BASE_URL || "https://www.alexandriareview.org";

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  // Kill reviewer tokens for a given blacklist row
  async function clearReviewerTokens(blacklistId) {
    await q(
      `
      UPDATE reviewer_journal_blacklist
      SET reviewer_accept_token = NULL,
          reviewer_reject_token = NULL
      WHERE id = ?
    `,
      [blacklistId]
    );
  }

  // Kill journal tokens for a given blacklist row
  async function clearJournalTokens(blacklistId) {
    await q(
      `
      UPDATE reviewer_journal_blacklist
      SET journal_accept_token = NULL,
          journal_reject_token = NULL
      WHERE id = ?
    `,
      [blacklistId]
    );
  }

async function sendAuthorReviewerRejectionEmail(blacklistId, rejectedBy) {
  if (typeof sendMail !== "function") return;

  const rows = await q(
    `SELECT
       arbl.id,
       arbl.agreed_eth,
       arbl.status_reason,
       a.author_email,
       r.email AS reviewer_email,
       r.nickname AS reviewer_nickname,
       s.paper_original_name
     FROM author_reviewer_blacklist arbl
     JOIN authors a ON a.id = arbl.author_id
     JOIN reviewers r ON r.id = arbl.reviewer_id
     JOIN submissions s ON s.id = arbl.submission_id
     WHERE arbl.id = ?
     LIMIT 1`,
    [blacklistId]
  );

  if (!rows.length) return;

  const row = rows[0];

  const subject = "Alexandria Review – Review proposal rejected";

  if (rejectedBy === "author" && row.reviewer_email) {
    await sendMail(
      row.reviewer_email,
      subject,
      [
        "The author has rejected the proposed review contract.",
        "",
        `Submission: ${row.paper_original_name || "N/A"}`,
        `Proposed amount: ${row.agreed_eth} ETH`,
        "",
        "This author-reviewer pair has been blacklisted from this proposal path.",
        "",
        "Sincerely,",
        "Alexandria Review",
      ].join("\n")
    );
  }

  if (rejectedBy === "reviewer" && row.author_email) {
    await sendMail(
      row.author_email,
      subject,
      [
        "The reviewer has rejected the proposed review contract.",
        "",
        `Reviewer: ${row.reviewer_nickname || "Reviewer"}`,
        `Submission: ${row.paper_original_name || "N/A"}`,
        `Proposed amount: ${row.agreed_eth} ETH`,
        "",
        "This author-reviewer pair has been blacklisted from this proposal path.",
        "",
        "Sincerely,",
        "Alexandria Review",
      ].join("\n")
    );
  }
}


  async function getBlacklistIds(blacklistId) {
    const rows = await q(
      `SELECT reviewer_id, journal_id FROM reviewer_journal_blacklist WHERE id = ? LIMIT 1`,
      [blacklistId]
    );
    return rows[0] || null;
  }

  function normStr(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function uniq5(arr) {
  const out = [];
  const seen = new Set();
  for (const x of arr || []) {
    const s = normStr(x);
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= 5) break;
  }
  return out;
}

function extractSections(row) {
  return uniq5([
    row?.section_code1,
    row?.section_code2,
    row?.section_code3,
    row?.section_code4,
    row?.section_code5,
  ]);
}

function computeContractCategories(revTerms, jourTerms) {
  const classR = normStr(revTerms?.class_code);
  const classJ = normStr(jourTerms?.class_code);
  if (!classR || !classJ || classR !== classJ) {
    throw new Error("category_mismatch_class");
  }

  const divR = normStr(revTerms?.division_code);
  const divJ = normStr(jourTerms?.division_code);

  // allow broad-vs-specific, but not conflicting specific-vs-specific
  if (divR && divJ && divR !== divJ) {
    throw new Error("category_mismatch_division");
  }
  const division = divR || divJ || null;

  const secR = extractSections(revTerms);
  const secJ = extractSections(jourTerms);

  let section_codes = [];
  if (secR.length && secJ.length) {
    const setJ = new Set(secJ);
    section_codes = secR.filter((s) => setJ.has(s));
  } else if (secR.length) {
    section_codes = secR.slice();
  } else if (secJ.length) {
    section_codes = secJ.slice();
  } else {
    section_codes = [];
  }

  section_codes = uniq5(section_codes);

  return { class_code: classR, division_code: division, section_codes };
}

async function writeContractCategoriesJson(q, contractId, payload) {
  await q(
    `UPDATE reviewer_journal_contracts
     SET categories_json = ?, updated_at = NOW()
     WHERE id = ?`,
    [JSON.stringify(payload), contractId]
  );
}

async function loadLatestReviewerTerms(q, reviewerId) {
  // NOTE: if your reviewer_terms table uses version, change ORDER BY accordingly
  const rows = await q(
    `SELECT class_code, division_code,
            section_code1, section_code2, section_code3, section_code4, section_code5,
            id, created_at
     FROM reviewer_terms
     WHERE reviewer_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [reviewerId]
  );
  return rows[0] || null;
}

async function loadLatestJournalTerms(q, journalId) {
  const rows = await q(
    `SELECT class_code, division_code,
            section_code1, section_code2, section_code3, section_code4, section_code5,
            id, version, created_at
     FROM journal_terms
     WHERE journal_id = ?
     ORDER BY version DESC, id DESC
     LIMIT 1`,
    [journalId]
  );
  return rows[0] || null;
}


  // Ensure there is a contract row when a proposal becomes ACTIVE
async function ensureContractFromBlacklist(blacklistId) {
  // Look up the proposal row
  const rows = await q(
    `
    SELECT reviewer_id, journal_id, agreed_percent
    FROM reviewer_journal_blacklist
    WHERE id = ?
    LIMIT 1
    `,
    [blacklistId]
  );
  if (!rows.length) return;

  const bl = rows[0];

  // See if we already have a contract for this blacklist entry
  const existing = await q(
    `
    SELECT id, contract_status
    FROM reviewer_journal_contracts
    WHERE reviewer_id = ?
      AND journal_id = ?
      AND contract_status = 'active'
    LIMIT 1
    `,
    [b.reviewer_id, b.selected_journal_id]
  );

  let contractId = null;

  if (existing.length) {
    contractId = existing[0].id;

    // If it exists but is not active, re-activate it
    if (existing[0].contract_status !== "active") {
      await q(
        `
        UPDATE reviewer_journal_contracts
        SET contract_status = 'active',
            ended_at = NULL,
            updated_at = NOW()
        WHERE id = ?
        `,
        [contractId]
      );
    }
  } else {
    // First time this pair becomes active: insert a new contract
    const result = await q(
      `
      INSERT INTO reviewer_journal_contracts (
        reviewer_id,
        journal_id,
        agreed_percent,
        contract_status,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, 'active', ?, NOW(), NOW())
      `,
      [bl.reviewer_id, bl.journal_id, bl.agreed_percent, blacklistId]
    );

    // mysql2 callback-style returns an OkPacket here
    contractId = result?.insertId || null;
  }

  // Now compute + persist categories_json (this is the important missing piece)
  if (!contractId) return;

  try {
    const revTerms = await loadLatestReviewerTerms(q, bl.reviewer_id);
    const jourTerms = await loadLatestJournalTerms(q, bl.journal_id);

    if (!revTerms || !jourTerms) {
      console.warn(
        "[contracts] Missing terms; cannot write categories_json",
        { blacklistId, reviewerId: bl.reviewer_id, journalId: bl.journal_id }
      );
      return;
    }

    const cats = computeContractCategories(revTerms, jourTerms);

    const payload = {
      ...cats,
      source: "proposalsRoutes.ensureContractFromBlacklist",
      reviewer_terms_id: revTerms.id || null,
      journal_terms_id: jourTerms.id || null,
      computed_at: new Date().toISOString(),
    };

    await writeContractCategoriesJson(q, contractId, payload);

    console.log("[contracts] categories_json updated", {
      contractId,
      blacklistId,
      ...cats,
    });
  } catch (e) {
    console.warn("[contracts] Failed to compute/write categories_json", {
      blacklistId,
      contractId,
      err: e?.message || String(e),
    });
  }
}


  // Simple HTML response: message + Close button only
  function sendHtml(res, message) {
    const safeMessage = String(message || "");
    res
      .status(200)
      .type("html")
      .send(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Alexandria Review</title>
  </head>
  <body>
    <p>${safeMessage}</p>
    <button onclick="window.close()">Close</button>
    <p>If this window does not close automatically, you may close it manually.</p>
  </body>
</html>`);
  }

  // Email both parties when status changes (if sendMail provided)
  async function sendStatusEmailForPair(blacklistId, statusLabel) {
    if (typeof sendMail !== "function") return;

    try {
      // 1) Look up the blacklist entry (proposal)
      const rows = await q(
        `
        SELECT id, reviewer_id, journal_id, agreed_percent
        FROM reviewer_journal_blacklist
        WHERE id = ?
        LIMIT 1
      `,
        [blacklistId]
      );
      if (!rows.length) {
        console.warn(
          "[proposals] sendStatusEmailForPair: no blacklist row for id",
          blacklistId
        );
        return;
      }
      const bl = rows[0];

      // 2) Reviewer info
      const revRows = await q(
        `
        SELECT nickname AS name, email, orcid_id
        FROM reviewers
        WHERE id = ?
        LIMIT 1
      `,
        [bl.reviewer_id]
      );
      const reviewer = revRows[0] || {};
      const reviewerName = reviewer.name || "Reviewer";
      const reviewerEmail = reviewer.email || null;
      const orcidId = reviewer.orcid_id || null;
      const orcidUrl = orcidId ? `https://orcid.org/${orcidId}` : null;

      // 3) Journal info
      const jourRows = await q(
        `
        SELECT
          name AS journalName,
          ojs_base_url AS journalUrl,
          COALESCE(ojs_contact_email, contact_email) AS contactEmail
        FROM journals
        WHERE id = ?
        LIMIT 1
      `,
        [bl.journal_id]
      );
      const journal = jourRows[0] || {};
      const journalName = journal.journalName || "Journal";
      const journalEmail = journal.contactEmail || null;
      const journalUrl = journal.journalUrl || null;

      const pct = bl.agreed_percent != null ? Number(bl.agreed_percent) : null;
      const pctText = Number.isFinite(pct) ? `${pct}%` : "N/A";

      let subject;
      let bodyLines = [];

      if (statusLabel === "active") {
        subject = "Alexandria Review – Contract now active";
        bodyLines = [
          `The proposal between reviewer "${reviewerName}" and journal "${journalName}" is now ACTIVE.`,
          "",
          `Agreed percentage of author fee to journal: ${pctText}.`,
        ];
      } else if (statusLabel === "blacklisted") {
        subject = "Alexandria Review – Proposal rejected and blacklisted";
        bodyLines = [
          `The proposal between reviewer "${reviewerName}" and journal "${journalName}" has been rejected.`,
          "",
          "This reviewer–journal pair is now blacklisted from further automatic matching.",
        ];
      } else if (statusLabel === "R_accepted") {
        subject = "Alexandria Review – Reviewer has accepted proposal";
        bodyLines = [
          `The reviewer "${reviewerName}" has ACCEPTED a proposal with journal "${journalName}".`,
          "",
          `Agreed percentage of author fee to journal: ${pctText}.`,
          "",
          "When the journal also accepts, the contract will become ACTIVE.",
        ];
      } else if (statusLabel === "J_accepted") {
        subject = "Alexandria Review – Journal has accepted proposal";
        bodyLines = [
          `The journal "${journalName}" has ACCEPTED a proposal with reviewer "${reviewerName}".`,
          "",
          `Agreed percentage of author fee to journal: ${pctText}.`,
          "",
          "When the reviewer also accepts, the contract will become ACTIVE.",
        ];
      } else {
        subject = "Alexandria Review – Proposal status updated";
        bodyLines = [
          `The proposal between reviewer "${reviewerName}" and journal "${journalName}" has changed status to: ${statusLabel}.`,
        ];
      }

      if (orcidUrl) {
        bodyLines.push("", "Reviewer ORCID:", orcidUrl);
      }
      if (journalUrl) {
        bodyLines.push("", "Journal page:", journalUrl);
      }
      bodyLines.push("", "Sincerely,", "Alexandria Review");

      const body = bodyLines.join("\n");

      const recipients = new Set();
      if (reviewerEmail) recipients.add(reviewerEmail);
      if (journalEmail) recipients.add(journalEmail);

      for (const email of recipients) {
        await sendMail(email, subject, body);
      }
    } catch (err) {
      console.error("[proposals] sendStatusEmailForPair error", err);
    }
  }

async function activateAuthorReviewerContract(blacklistId) {
const rows = await q(
  `SELECT
     arbl.id,
     arbl.author_id,
     arbl.reviewer_id,
     arbl.submission_id,
     arbl.selected_journal_id,
     arbl.agreed_eth
   FROM author_reviewer_blacklist arbl
   WHERE arbl.id = ?
   LIMIT 1`,
  [blacklistId]
);

  if (!rows.length) {
    throw new Error("blacklist_row_not_found");
  }

  const bl = rows[0];
const termsRows = await q(
  `SELECT
     turnaround_days,
     max_revisions
   FROM reviewer_terms
   WHERE reviewer_id = ?
   ORDER BY created_at DESC, id DESC
   LIMIT 1`,
  [bl.reviewer_id]
);

const terms = termsRows[0] || {};
const turnaroundDays = terms.turnaround_days || null;
const maxRevisions = terms.max_revisions || null;
  const agreedEth = Number(bl.agreed_eth);

  if (!Number.isFinite(agreedEth) || agreedEth <= 0) {
    throw new Error("invalid_agreed_eth");
  }

  // Idempotency: if contract already exists, do not create/lock twice.
  const existingContracts = await q(
    `
    SELECT id
    FROM author_reviewer_contracts
    WHERE author_id = ?
      AND reviewer_id = ?
      AND submission_id = ?
      AND contract_status IN ('active', 'fulfilled')
    LIMIT 1
    `,
    [b.author_id, b.reviewer_id, b.submission_id]
  );

  let contractId = existingContracts?.[0]?.id || null;


if (!contractId) {
  const reviewerSubmissionToken = crypto.randomBytes(32).toString("hex");
  const reviewerAbstractToken = crypto.randomBytes(32).toString("hex");

  const result = await q(
    `INSERT INTO author_reviewer_contracts
       (
         author_id,
         reviewer_id,
         submission_id,
         selected_journal_id,
         agreed_eth,
         contract_status,
         escrow_locked,
         created_at,
         updated_at,
         turnaround_days,
         max_revisions,
         activated_at,
         review_due_at,
         reviewer_submission_token,
         reviewer_abstract_token
       )
     VALUES (
       ?, ?, ?, ?, ?,
       'active',
       ?, 0,
       NOW(), NOW(),
       ?, ?,
       NOW(),
       DATE_ADD(NOW(), INTERVAL ? DAY),
       ?, ?
     )`,
    [
      bl.author_id,
      bl.reviewer_id,
      bl.submission_id,
      bl.selected_journal_id || null,
      bl.agreed_eth,
      blacklistId,
      turnaroundDays,
      maxRevisions,
      turnaroundDays || 0,
      reviewerSubmissionToken,
      reviewerAbstractToken,
    ]
  );

  contractId = result.insertId;
}

  // Check whether escrow already locked for this contract.
  const existingLocks = await q(
    `SELECT id
     FROM author_escrow_transactions
     WHERE source_table = 'author_reviewer_contracts'
       AND source_id = ?
       AND transaction_type = 'contract_lock'
     LIMIT 1`,
    [contractId]
  );

  if (!existingLocks.length) {
    const lastRows = await q(
      `SELECT
         running_balance_eth,
         running_locked_eth,
         running_available_eth
       FROM author_escrow_transactions
       WHERE author_id = ?
       ORDER BY id DESC
       LIMIT 1`,
      [bl.author_id]
    );

    const last = lastRows[0] || {
      running_balance_eth: 0,
      running_locked_eth: 0,
      running_available_eth: 0,
    };

    const balance = Number(last.running_balance_eth || 0);
    const locked = Number(last.running_locked_eth || 0);
    const available = Number(last.running_available_eth || 0);

    if (available + 1e-12 < agreedEth) {
      throw new Error("insufficient_author_available_escrow");
    }

    const newLocked = locked + agreedEth;
    const newAvailable = available - agreedEth;

    await q(
      `INSERT INTO author_escrow_transactions
         (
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
         )
       VALUES
         (?, 'system', 'contract_lock',
          'author_reviewer_contracts', ?,
          0, 0, ?, 0, ?,
          ?, ?, ?,
          ?)`,
      [
        bl.author_id,
        contractId,
        bl.agreed_eth,
        bl.agreed_eth,
        balance,
        newLocked,
        newAvailable,
        `Contract #${contractId} activated. ${bl.agreed_eth} ETH locked for author-reviewer review contract.`,
      ]
    );

    await q(
      `UPDATE author_reviewer_contracts
       SET escrow_locked = 1,
           escrow_locked_at = NOW(),
           updated_at = NOW()
       WHERE id = ?`,
      [contractId]
    );
  }

  await q(
    `UPDATE author_reviewer_blacklist
     SET status = 'active',
         status_reason = 'both_accepted',
         last_status_at = NOW()
     WHERE id = ?`,
    [blacklistId]
  );

  await sendAuthorReviewerContractActiveEmail(contractId);

  return contractId;
}

async function sendAuthorReviewerContractActiveEmail(contractId) {
  if (typeof sendMail !== "function") return;

  const rows = await q(
    `SELECT
       arc.id AS contract_id,
       arc.agreed_eth,
       arc.created_at,
       arc.author_id,
       arc.reviewer_id,
       arc.submission_id,
       arc.selected_journal_id,
       arc.turnaround_days,
       arc.max_revisions,
       arc.reviewer_submission_token,
       arc.reviewer_abstract_token,
       a.author_email,
       r.email AS reviewer_email,
       r.nickname AS reviewer_nickname,
       s.paper_original_name,
       j.name AS journal_name
     FROM author_reviewer_contracts arc
     JOIN authors a ON a.id = arc.author_id
     JOIN reviewers r ON r.id = arc.reviewer_id
     JOIN submissions s ON s.id = arc.submission_id
     LEFT JOIN journals j ON j.id = arc.selected_journal_id
     WHERE arc.id = ?
     LIMIT 1`,
    [contractId]
  );

  if (!rows.length) return;

  const c = rows[0];

const apiBase =
  process.env.API_BASE_URL || "https://ar-api.alexandriareview.org";

const submissionUrl =
  `${apiBase}/api/proposals/author-reviewer/reviewer/submission?token=${c.reviewer_submission_token}`;

const abstractUrl =
  `${apiBase}/api/proposals/author-reviewer/reviewer/contract-abstract?token=${c.reviewer_abstract_token}`;

  const subject = `Alexandria Review – Contract #${c.contract_id} is now active`;

const common = [
  `Contract #${c.contract_id} is now active.`,
  "",
  `Submission: ${c.paper_original_name || "N/A"}`,
  `Selected Journal: ${c.journal_name || "N/A"}`,
  `Reviewer: ${c.reviewer_nickname || "Reviewer"}`,
  `Agreed Amount: ${c.agreed_eth} ETH`,
  `Turnaround Period: ${c.turnaround_days} days`,
  `Maximum Revisions: ${c.max_revisions}`,
  "",
  "The Author and Reviewer have mutually agreed to enter into this review contract.",
  "",
  "The Reviewer will receive access to the submission immediately.",
  "",
  `The Reviewer shall, within ${c.turnaround_days} days, either:`,
  "",
  "1. Submit a review and forward the submission and review to the selected Journal; or",
  "2. Request revisions from the Author.",
  "",
  `If revisions are requested, the Author shall respond within ${c.turnaround_days} days.`,
  "",
  `This review and revision cycle may continue up to a maximum of ${c.max_revisions} revisions.`,
  "",
  "The Reviewer may end the cycle at any time by preparing a final review. The final review becomes permanently attached to the submission and is forwarded together with the submission to the Journal selected by the Author.",
  "",
  "The Author may cancel this contract at any time before the final review is completed.",
  "",
  "If the submission is forwarded to the selected Journal, the agreed compensation will be released according to the terms of the contract.",
  "",
  "If the Reviewer fails to meet a contractual deadline, the contract will be terminated, all locked funds will be returned to the Author, and the Author and Reviewer will be blacklisted from each other.",
  "",
  "If the Author fails to meet a contractual deadline or cancels the contract, the contract will be terminated. Compensation for completed work may be released to the Reviewer, with any remaining funds returned to the Author.",
  "",
  "Back up all submissions, reviews, and revisions. Alexandria Review does not permanently store submission files after contract completion.",
  "",
  "No response is required to this email.",
  "",
  "Sincerely,",
  "Alexandria Review",
].join("\n");
  if (c.author_email) {
    await sendMail(c.author_email, subject, common);
  }

if (c.reviewer_email) {
  const reviewerBody = [
    common,
    "",
    "Download Links",
    "",
    "Abstract:",
    abstractUrl,
    "",
    "Submission:",
    submissionUrl,
  ].join("\n");

  await sendMail(c.reviewer_email, subject, reviewerBody);
}
}


  // ---------------------------------------------------------------------------
  // REVIEWER decision handlers
  // ---------------------------------------------------------------------------

  async function handleReviewerDecision(req, res, accepted) {
    const token = String(req.query.token || "").trim();
    if (!token) {
      return sendHtml(res, "Missing or invalid token.");
    }

    const rows = await q(
      `
      SELECT id, status
      FROM reviewer_journal_blacklist
      WHERE reviewer_accept_token = ? OR reviewer_reject_token = ?
      LIMIT 1
    `,
      [token, token]
    );
    if (!rows.length) {
      return sendHtml(
        res,
        "This proposal token is no longer valid, or the proposal has already been resolved."
      );
    }

    const row = rows[0];

    // Already final
    if (row.status === "active") {
      return sendHtml(
        res,
        "This proposal has already been accepted and is active."
      );
    }
    if (row.status === "blacklisted") {
      return sendHtml(
        res,
        "This proposal has already been rejected and both parties are blacklisted."
      );
    }

    if (!accepted) {
      // Reviewer REJECT
      await q(
        `
        UPDATE reviewer_journal_blacklist
        SET status = 'blacklisted',
            status_reason = 'R_rejected',
            last_status_at = NOW()
        WHERE id = ?
      `,
        [row.id]
      );
      await clearReviewerTokens(row.id);
      await sendStatusEmailForPair(row.id, "blacklisted");
      return sendHtml(
        res,
        "You have rejected this proposal. Both you and the journal are now blacklisted from each other."
      );
    }

    // Reviewer ACCEPT
    if (row.status === "pending") {
      await q(
        `
        UPDATE reviewer_journal_blacklist
        SET status = 'R_accepted',
            last_status_at = NOW()
        WHERE id = ?
      `,
        [row.id]
      );
      await clearReviewerTokens(row.id);
      await sendStatusEmailForPair(row.id, "R_accepted");
      return sendHtml(
        res,
        "Thank you. Your acceptance has been recorded. The journal must also accept for the contract to become active."
      );
    }

    if (row.status === "J_accepted") {
      await q(
        `
        UPDATE reviewer_journal_blacklist
        SET status = 'active',
            last_status_at = NOW()
        WHERE id = ?
      `,
        [row.id]
      );

      const ids = await getBlacklistIds(row.id);
      if (ids?.journal_id) {
        const r = await q(
          `UPDATE journals
           SET status='active', updated_at=NOW()
           WHERE id = ?`,
          [ids.journal_id]
        );
        console.log("[JOURNAL STATUS FLIP] affectedRows=", r.affectedRows, "journalId=", ids.journal_id);
      }

      // Contract + token cleanup
      await ensureContractFromBlacklist(row.id);
      await clearReviewerTokens(row.id);
      await clearJournalTokens(row.id);
      await sendStatusEmailForPair(row.id, "active");

      return sendHtml(
        res,
        "Thank you. Both sides have accepted – the contract is now active."
      );
    }

    // Fallback
    return sendHtml(res, "Your response has been recorded.");
  }

  router.get("/reviewer/accept", (req, res) => {
    handleReviewerDecision(req, res, true).catch((err) => {
      console.error("[proposals] reviewer accept error", err);
      res.status(500).send("Server error while recording your decision.");
    });
  });

  router.get("/reviewer/reject", (req, res) => {
    handleReviewerDecision(req, res, false).catch((err) => {
      console.error("[proposals] reviewer reject error", err);
      res.status(500).send("Server error while recording your decision.");
    });
  });

  // ---------------------------------------------------------------------------
  // JOURNAL decision handlers
  // ---------------------------------------------------------------------------

  async function handleJournalDecision(req, res, accepted) {
    const token = String(req.query.token || "").trim();
    if (!token) {
      return sendHtml(res, "Missing or invalid token.");
    }

    const rows = await q(
      `
      SELECT id, status
      FROM reviewer_journal_blacklist
      WHERE journal_accept_token = ? OR journal_reject_token = ?
      LIMIT 1
    `,
      [token, token]
    );
    if (!rows.length) {
      return sendHtml(
        res,
        "This proposal token is no longer valid, or the proposal has already been resolved."
      );
    }

    const row = rows[0];

    // Already final
    if (row.status === "active") {
      return sendHtml(
        res,
        "This proposal has already been accepted and is active."
      );
    }
    if (row.status === "blacklisted") {
      return sendHtml(
        res,
        "This proposal has already been rejected and both parties are blacklisted."
      );
    }

    if (!accepted) {
      // Journal REJECT
      await q(
        `
        UPDATE reviewer_journal_blacklist
        SET status = 'blacklisted',
            status_reason = 'J_rejected',
            last_status_at = NOW()
        WHERE id = ?
      `,
        [row.id]
      );
      await clearJournalTokens(row.id);
      await sendStatusEmailForPair(row.id, "blacklisted");
      return sendHtml(
        res,
        "You have rejected this proposal. Both you and the reviewer are now blacklisted from each other."
      );
    }

    // Journal ACCEPT
    if (row.status === "pending") {
      await q(
        `
        UPDATE reviewer_journal_blacklist
        SET status = 'J_accepted',
            last_status_at = NOW()
        WHERE id = ?
      `,
        [row.id]
      );
      await clearJournalTokens(row.id);
      await sendStatusEmailForPair(row.id, "J_accepted");
      return sendHtml(
        res,
        "Thank you. Your acceptance has been recorded. The reviewer must also accept for the contract to become active."
      );
    }

    if (row.status === "R_accepted") {
      await q(
        `
        UPDATE reviewer_journal_blacklist
        SET status = 'active',
            last_status_at = NOW()
        WHERE id = ?
      `,
        [row.id]
      );

      const ids = await getBlacklistIds(row.id);
      if (ids?.journal_id) {
        const r = await q(
          `UPDATE journals
           SET status='active', updated_at=NOW()
           WHERE id = ?`,
          [ids.journal_id]
        );
        console.log("[JOURNAL STATUS FLIP] affectedRows=", r.affectedRows, "journalId=", ids.journal_id);
      }

      // Contract + token cleanup
      await ensureContractFromBlacklist(row.id);
      await clearReviewerTokens(row.id);
      await clearJournalTokens(row.id);
      await sendStatusEmailForPair(row.id, "active");

      return sendHtml(
        res,
        "Thank you. Both sides have accepted – the contract is now active."
      );
    }

    // Fallback
    return sendHtml(res, "Your response has been recorded.");
  }

  router.get("/journal/accept", (req, res) => {
    handleJournalDecision(req, res, true).catch((err) => {
      console.error("[proposals] journal accept error", err);
      res.status(500).send("Server error while recording your decision.");
    });
  });

  router.get("/journal/reject", (req, res) => {
    handleJournalDecision(req, res, false).catch((err) => {
      console.error("[proposals] journal reject error", err);
      res.status(500).send("Server error while recording your decision.");
    });
  });

  // ---------------------------------------------------------------------------
  // AUTHOR-REVIEWER JOURNALS CHOICE
  // ---------------------------------------------------------------------------

  async function loadCompatibleAuthorReviewerJournals(rowId) {
    const rows = await q(
      `
      SELECT DISTINCT
        j.id,
        j.name
      FROM author_reviewer_blacklist arbl
      JOIN author_journal_selections ajs
        ON ajs.author_id = arbl.author_id
       AND ajs.submission_id = arbl.submission_id
      JOIN reviewer_journal_contracts rjc
        ON rjc.journal_id IN (
          ajs.journal_id1,
          ajs.journal_id2,
          ajs.journal_id3
        )
       AND rjc.reviewer_id = arbl.reviewer_id
       AND rjc.contract_status = 'active'
      JOIN journals j
        ON j.id = rjc.journal_id
      WHERE arbl.id = ?
      ORDER BY j.name ASC
      `,
      [rowId]
    );

    return rows || [];
  }

  // ---------------------------------------------------------------------------
  // AUTHOR-REVIEWER decision handlers
  // ---------------------------------------------------------------------------

  async function clearAuthorReviewerAuthorTokens(blacklistId) {
    await q(
      `UPDATE author_reviewer_blacklist
       SET author_accept_token = NULL,
           author_reject_token = NULL
       WHERE id = ?`,
      [blacklistId]
    );
  }

  async function clearAuthorReviewerReviewerTokens(blacklistId) {
    await q(
      `UPDATE author_reviewer_blacklist
       SET reviewer_accept_token = NULL,
           reviewer_reject_token = NULL
       WHERE id = ?`,
      [blacklistId]
    );
  }

  async function handleAuthorReviewerAuthorDecision(req, res, accepted) {
    const token = String(req.query.token || "").trim();
    if (!token) return sendHtml(res, "Missing or invalid token.");

    const rows = await q(
      `SELECT id, status
       FROM author_reviewer_blacklist
       WHERE author_accept_token = ? OR author_reject_token = ?
       LIMIT 1`,
      [token, token]
    );

    if (!rows.length) {
      return sendHtml(res, "This proposal token is no longer valid, or the proposal has already been resolved.");
    }

    const row = rows[0];

    if (row.status === "active") {
      return sendHtml(res, "This proposal has already been accepted and is active.");
    }

    if (row.status === "blacklisted") {
      return sendHtml(res, "This proposal has already been rejected and both parties are blacklisted.");
    }

    if (!accepted) {
      await q(
        `UPDATE author_reviewer_blacklist
         SET status = 'blacklisted',
             status_reason = 'A_rejected',
             is_permanent = 1,
             last_status_at = NOW()
         WHERE id = ?`,
        [row.id]
      );

      await clearAuthorReviewerAuthorTokens(row.id);
      await sendAuthorReviewerRejectionEmail(row.id, "author");

      return sendHtml(
        res,
        "You have rejected this proposal. The author-reviewer pair is now blacklisted. You may close this window."
      );
    }

if (row.status === "pending") {
  const journals = await loadCompatibleAuthorReviewerJournals(row.id);

  if (!journals.length) {
    return sendHtml(
      res,
      "No compatible journal could be found for this proposal. Please contact Alexandria Review."
    );
  }

  if (journals.length === 1) {
    await q(
      `UPDATE author_reviewer_blacklist
       SET status = 'A_accepted',
           selected_journal_id = ?,
           last_status_at = NOW()
       WHERE id = ?`,
      [journals[0].id, row.id]
    );

    await clearAuthorReviewerAuthorTokens(row.id);

    return sendHtml(
      res,
      `Thank you. Your acceptance has been recorded for journal: ${journals[0].name}. The reviewer must also accept before the review contract becomes active. You may close this window.`
    );
  }

  const options = journals
    .map(
      (j) =>
        `<option value="${j.id}">${String(j.name).replace(/</g, "&lt;").replace(/>/g, "&gt;")}</option>`
    )
    .join("");

  return res
    .status(200)
    .type("html")
    .send(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Select Journal</title>
  </head>
  <body>
    <h2>Select one journal for this review contract</h2>
    <form method="POST" action="/api/proposals/author-reviewer/author/accept-journal">
      <input type="hidden" name="token" value="${token}" />
      <label>Journal:</label>
      <select name="journal_id" required>
        ${options}
      </select>
      <button type="submit">Accept proposal with selected journal</button>
    </form>
  </body>
</html>`);
}

if (row.status === "R_accepted") {
  const journals = await loadCompatibleAuthorReviewerJournals(row.id);

  if (!journals.length) {
    return sendHtml(
      res,
      "No compatible journal could be found for this proposal. Please contact Alexandria Review."
    );
  }

  const selectedJournalId = journals[0].id;

  await q(
    `UPDATE author_reviewer_blacklist
     SET selected_journal_id = ?
     WHERE id = ?`,
    [selectedJournalId, row.id]
  );

  const contractId = await activateAuthorReviewerContract(row.id);

  await clearAuthorReviewerAuthorTokens(row.id);
  await clearAuthorReviewerReviewerTokens(row.id);

  return sendHtml(
    res,
    `Thank you. Both sides have accepted. Contract #${contractId} is now active. You may close this window.`
  );
}

    return sendHtml(res, "Your response has been recorded. You may close this window.");
  }

  async function handleAuthorReviewerReviewerDecision(req, res, accepted) {
    const token = String(req.query.token || "").trim();
    if (!token) return sendHtml(res, "Missing or invalid token.");

    const rows = await q(
      `SELECT id, status
       FROM author_reviewer_blacklist
       WHERE reviewer_accept_token = ? OR reviewer_reject_token = ?
       LIMIT 1`,
      [token, token]
    );

    if (!rows.length) {
      return sendHtml(res, "This proposal token is no longer valid, or the proposal has already been resolved.");
    }

    const row = rows[0];

    if (row.status === "active") {
      return sendHtml(res, "This proposal has already been accepted and is active.");
    }

    if (row.status === "blacklisted") {
      return sendHtml(res, "This proposal has already been rejected and both parties are blacklisted.");
    }

    if (!accepted) {
      await q(
        `UPDATE author_reviewer_blacklist
         SET status = 'blacklisted',
             status_reason = 'R_rejected',
             is_permanent = 1,
             last_status_at = NOW()
         WHERE id = ?`,
        [row.id]
      );

      await clearAuthorReviewerReviewerTokens(row.id);
      await sendAuthorReviewerRejectionEmail(row.id, "reviewer");
      return sendHtml(
        res,
        "You have rejected this proposal. The author-reviewer pair is now blacklisted. You may close this window."
      );
    }

    if (row.status === "pending") {
      await q(
        `UPDATE author_reviewer_blacklist
         SET status = 'R_accepted',
             last_status_at = NOW()
         WHERE id = ?`,
        [row.id]
      );

      await clearAuthorReviewerReviewerTokens(row.id);

      return sendHtml(
        res,
        "Thank you. Your acceptance has been recorded. The author must also accept before the review contract becomes active. You may close this window."
      );
    }

if (row.status === "A_accepted") {
const checkRows = await q(
  `SELECT selected_journal_id
   FROM author_reviewer_blacklist
   WHERE id = ?
   LIMIT 1`,
  [row.id]
);

if (!checkRows?.[0]?.selected_journal_id) {
  return sendHtml(
    res,
    "No journal has been selected for this proposal. The contract cannot be activated."
  );
}
  const contractId = await activateAuthorReviewerContract(row.id);

  await clearAuthorReviewerAuthorTokens(row.id);
  await clearAuthorReviewerReviewerTokens(row.id);

  return sendHtml(
    res,
    `Thank you. Both sides have accepted. Contract #${contractId} is now active. You may close this window.`
  );
}

    return sendHtml(res, "Your response has been recorded. You may close this window.");
  }

  router.get("/author-reviewer/author/accept", (req, res) => {
    handleAuthorReviewerAuthorDecision(req, res, true).catch((err) => {
      console.error("[proposals] author-reviewer author accept error", err);
      res.status(500).send("Server error while recording your decision.");
    });
  });

  router.get("/author-reviewer/author/reject", (req, res) => {
    handleAuthorReviewerAuthorDecision(req, res, false).catch((err) => {
      console.error("[proposals] author-reviewer author reject error", err);
      res.status(500).send("Server error while recording your decision.");
    });
  });

  router.get("/author-reviewer/reviewer/accept", (req, res) => {
    handleAuthorReviewerReviewerDecision(req, res, true).catch((err) => {
      console.error("[proposals] author-reviewer reviewer accept error", err);
      res.status(500).send("Server error while recording your decision.");
    });
  });

  router.get("/author-reviewer/reviewer/reject", (req, res) => {
    handleAuthorReviewerReviewerDecision(req, res, false).catch((err) => {
      console.error("[proposals] author-reviewer reviewer reject error", err);
      res.status(500).send("Server error while recording your decision.");
    });
  });

  router.get("/author-reviewer/reviewer/abstract", async (req, res) => {
    try {
      const token = String(req.query.token || "").trim();

      if (!token) {
        return res.status(400).send("Missing token.");
      }

      const rows = await q(
        `
        SELECT
          arbl.id,
          arbl.submission_id,
          s.abstract_storage_path,
          s.abstract_original_name
        FROM author_reviewer_blacklist arbl
        JOIN submissions s
          ON s.id = arbl.submission_id
        WHERE arbl.reviewer_accept_token = ?
           OR arbl.reviewer_reject_token = ?
        LIMIT 1
        `,
        [token, token]
      );

      if (!rows.length) {
        return res.status(404).send("Abstract not found or token no longer valid.");
      }

      const row = rows[0];

    const path = await import("path");
    const fs = await import("fs");

    const UPLOAD_ROOT = process.env.UPLOAD_ROOT
      ? path.default.resolve(process.env.UPLOAD_ROOT)
      : "/var/lib/alexandria-review/uploads";

    const uploadsRoot = path.default.resolve(UPLOAD_ROOT);

    const fullPath = path.default.resolve(
      uploadsRoot,
      row.abstract_storage_path
    );

    if (!fullPath.startsWith(uploadsRoot)) {
      return res.status(403).send("Invalid file path.");
    }

    if (!fs.default.existsSync(fullPath)) {
      return res.status(404).send("Abstract file not found on server.");
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${row.abstract_original_name || "abstract.pdf"}"`
    );

    return fs.default.createReadStream(fullPath).pipe(res);
    } catch (e) {
      console.error("[proposals] author-reviewer abstract error", e);
      return res.status(500).send("Server error while loading abstract.");
    }
  });

router.get("/author-reviewer/reviewer/contract-abstract", async (req, res) => {
  try {
    const token = String(req.query.token || "").trim();
    if (!token) return res.status(400).send("Missing token.");

    const rows = await q(
      `SELECT
         arc.id,
         s.abstract_storage_path,
         s.abstract_original_name
       FROM author_reviewer_contracts arc
       JOIN submissions s
         ON s.id = arc.submission_id
       WHERE arc.reviewer_abstract_token = ?
         AND arc.contract_status = 'active'
       LIMIT 1`,
      [token]
    );

    if (!rows.length) {
      return res.status(404).send("Abstract not found or contract is not active.");
    }

    const row = rows[0];

    const path = await import("path");
    const fs = await import("fs");

    const UPLOAD_ROOT = process.env.UPLOAD_ROOT
      ? path.default.resolve(process.env.UPLOAD_ROOT)
      : "/var/lib/alexandria-review/uploads";

    const uploadsRoot = path.default.resolve(UPLOAD_ROOT);
    const fullPath = path.default.resolve(uploadsRoot, row.abstract_storage_path);

    if (!fullPath.startsWith(uploadsRoot)) {
      return res.status(403).send("Invalid file path.");
    }

    if (!fs.default.existsSync(fullPath)) {
      return res.status(404).send("Abstract file not found on server.");
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${row.abstract_original_name || "abstract.pdf"}"`
    );

    return fs.default.createReadStream(fullPath).pipe(res);
  } catch (e) {
    console.error("[proposals] reviewer contract abstract error", e);
    return res.status(500).send("Server error while loading abstract.");
  }
});

router.get("/author-reviewer/reviewer/submission", async (req, res) => {
  try {
    const token = String(req.query.token || "").trim();
    if (!token) return res.status(400).send("Missing token.");

    const rows = await q(
      `SELECT
         arc.id,
         s.paper_storage_path,
         s.paper_original_name
       FROM author_reviewer_contracts arc
       JOIN submissions s ON s.id = arc.submission_id
       WHERE arc.reviewer_submission_token = ?
         AND arc.contract_status = 'active'
       LIMIT 1`,
      [token]
    );

    if (!rows.length) {
      return res.status(404).send("Submission not found or contract is not active.");
    }

    const row = rows[0];

    const path = await import("path");
    const fs = await import("fs");

    const UPLOAD_ROOT = process.env.UPLOAD_ROOT
      ? path.default.resolve(process.env.UPLOAD_ROOT)
      : "/var/lib/alexandria-review/uploads";

    const uploadsRoot = path.default.resolve(UPLOAD_ROOT);
    const fullPath = path.default.resolve(uploadsRoot, row.paper_storage_path);

    if (!fullPath.startsWith(uploadsRoot)) {
      return res.status(403).send("Invalid file path.");
    }

    if (!fs.default.existsSync(fullPath)) {
      return res.status(404).send("Submission file not found on server.");
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${row.paper_original_name || "submission.pdf"}"`
    );

    return fs.default.createReadStream(fullPath).pipe(res);
  } catch (e) {
    console.error("[proposals] reviewer submission error", e);
    return res.status(500).send("Server error while loading submission.");
  }
});

router.post(
  "/author-reviewer/author/accept-journal",
  express.urlencoded({ extended: false }),
  async (req, res) => {
    try {
      const token = String(req.body.token || "").trim();
      const journalId = Number(req.body.journal_id);

      if (!token || !Number.isInteger(journalId)) {
        return sendHtml(res, "Missing token or journal selection.");
      }

      const rows = await q(
        `SELECT id, status
         FROM author_reviewer_blacklist
         WHERE author_accept_token = ?
         LIMIT 1`,
        [token]
      );

      if (!rows.length) {
        return sendHtml(res, "This proposal token is no longer valid.");
      }

      const row = rows[0];

      if (row.status !== "pending") {
        return sendHtml(res, "This proposal is no longer pending.");
      }

      const journals = await loadCompatibleAuthorReviewerJournals(row.id);
      const allowed = journals.some((j) => Number(j.id) === journalId);

      if (!allowed) {
        return sendHtml(res, "Invalid journal selection for this proposal.");
      }

      await q(
        `UPDATE author_reviewer_blacklist
         SET status = 'A_accepted',
             selected_journal_id = ?,
             last_status_at = NOW()
         WHERE id = ?`,
        [journalId, row.id]
      );

      await clearAuthorReviewerAuthorTokens(row.id);

      const chosen = journals.find((j) => Number(j.id) === journalId);

      return sendHtml(
        res,
        `Thank you. Your acceptance has been recorded for journal: ${chosen?.name || "selected journal"}. The reviewer must also accept before the review contract becomes active. You may close this window.`
      );
    } catch (err) {
      console.error("[proposals] author-reviewer accept-journal error", err);
      return res.status(500).send("Server error while recording your decision.");
    }
  }
);

  return router;
}
