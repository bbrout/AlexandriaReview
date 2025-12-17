// backend/routes/proposalsRoutes.js
import express from "express";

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
    WHERE created_from_blacklist_id = ?
    LIMIT 1
    `,
    [blacklistId]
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
        created_from_blacklist_id,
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

  return router;
}
