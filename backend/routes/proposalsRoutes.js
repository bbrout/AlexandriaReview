// backend/routes/proposalsRoutes.js
import express from "express";

export default function proposalsRouter(dbPool,deps={}) {
  const db = dbPool.promise();
  const router = express.Router();
  const { sendMail } = deps;

  //
  // Helper: simple HTML response so the email click shows a nice message
  //
function sendHtml(res, message) {
  res
    .status(200)
    .type("html")
    .send(
      `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Alexandria Review</title>
    <style>
      body {
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        padding: 2rem;
      }
      .card {
        max-width: 600px;
        margin: 0 auto;
        border: 1px solid #ddd;
        border-radius: 8px;
        padding: 1.5rem;
      }
      button {
        margin-top: 1rem;
        padding: 0.5rem 1rem;
        border-radius: 4px;
        border: 1px solid #555;
        cursor: pointer;
      }
    </style>
  </head>
  <body>
    <div class="card">
      <p>${message}</p>
      <button onclick="window.close()">Close</button>
    </div>
  </body>
</html>`
    );
}

  async function sendStatusEmailForPair(blacklistId, status) {
    if (typeof sendMail !== "function") return;

    const [rows] = await db.query(
      `
        SELECT
          b.id,
          b.agreed_percent,
          r.nickname AS reviewer_name,
          r.email    AS reviewer_email,
          j.name     AS journal_name,
          COALESCE(j.ojs_contact_email, j.contact_email) AS journal_email
        FROM reviewer_journal_blacklist b
        JOIN reviewers r ON b.reviewer_id = r.id
        JOIN journals j  ON b.journal_id  = j.id
        WHERE b.id = ?
        LIMIT 1
      `,
      [blacklistId]
    );

    if (!rows.length) return;

    const info = rows[0];
    const reviewerName  = info.reviewer_name || "Reviewer";
    const reviewerEmail = info.reviewer_email || null;
    const journalName   = info.journal_name || "Journal";
    const journalEmail  = info.journal_email || null;

    let subject;
    let bodyLines;

    if (status === "active") {
      subject = "Alexandria Review – Contract now active";
      bodyLines = [
        `Dear ${reviewerName} and ${journalName},`,
        ``,
        "Your reviewer–journal contract on Alexandria Review is now ACTIVE.",
        ``,
        info.agreed_percent != null
          ? `Agreed author-fee share to journal: ${info.agreed_percent}%.`
          : "Agreed author-fee share to journal: (not recorded).",
        ``,
        "Sincerely,",
        "Alexandria Review",
      ];
    } else if (status === "blacklisted") {
      subject = "Alexandria Review – Proposal rejected and pair blacklisted";
      bodyLines = [
        `Dear ${reviewerName} and ${journalName},`,
        ``,
        "The proposal between you has been rejected.",
        "You are now blacklisted from each other for future matching.",
        ``,
        "Sincerely,",
        "Alexandria Review",
      ];
    } else {
      return; // nothing to send
    }

    const body = bodyLines.join("\n");

    if (reviewerEmail) {
      await sendMail(reviewerEmail, subject, body);
    }
    if (journalEmail) {
      await sendMail(journalEmail, subject, body);
    }
  }

  //
  // REVIEWER DECISION
  //
  async function handleReviewerDecision(req, res, accepted) {
    const token = String(req.query.token || "").trim();
    if (!token) {
      return sendHtml(res, "Missing or invalid token.");
    }

    const [rows] = await db.query(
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
      return sendHtml(res, "This proposal has already been accepted and is active.");
    }
    if (row.status === "blacklisted") {
      return sendHtml(
        res,
        "This proposal has already been rejected and both parties are blacklisted."
      );
    }

    if (!accepted) {
      // Reviewer REJECT
      await db.query(
        `
          UPDATE reviewer_journal_blacklist
          SET status = 'blacklisted', status_reason = 'R_rejected'
          WHERE id = ?
        `,
        [row.id]
      );
      return sendHtml(
        res,
        "You have rejected this proposal. Both you and the journal are now blacklisted from each other."
      );
    }

    // Reviewer ACCEPT
    if (row.status === "pending") {
      await db.query(
        `UPDATE reviewer_journal_blacklist SET status = 'R_accepted' WHERE id = ?`,
        [row.id]
      );
      return sendHtml(res, "Thank you. Your acceptance has been recorded.");
    }

    if (row.status === "J_accepted") {
      await db.query(
        `UPDATE reviewer_journal_blacklist SET status = 'active' WHERE id = ?`,
        [row.id]
      );
      //send "contract now active" emails to both sides
      await sendStatusEmailForPair(row.id, "active");

      return sendHtml(
        res,
        "Thank you. Both sides have accepted – the contract is now active."
      );
    }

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

  //
  // JOURNAL DECISION (same idea, using journal_*_token)
  //
  async function handleJournalDecision(req, res, accepted) {
    const token = String(req.query.token || "").trim();
    if (!token) {
      return sendHtml(res, "Missing or invalid token.");
    }

    const [rows] = await db.query(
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

    if (row.status === "active") {
      return sendHtml(res, "This proposal has already been accepted and is active.");
    }
    if (row.status === "blacklisted") {
      return sendHtml(
        res,
        "This proposal has already been rejected and both parties are blacklisted."
      );
    }

    if (!accepted) {
      await db.query(
        `
          UPDATE reviewer_journal_blacklist
          SET status = 'blacklisted', status_reason = 'J_rejected'
          WHERE id = ?
        `,
        [row.id]
      );
      return sendHtml(
        res,
        "You have rejected this proposal. Both you and the reviewer are now blacklisted from each other."
      );
    }

    // Journal ACCEPT
    if (row.status === "pending") {
      await db.query(
        `UPDATE reviewer_journal_blacklist SET status = 'J_accepted' WHERE id = ?`,
        [row.id]
      );
      return sendHtml(res, "Thank you. Your acceptance has been recorded.");
    }

    if (row.status === "R_accepted") {
      await db.query(
        `UPDATE reviewer_journal_blacklist SET status = 'active' WHERE id = ?`,
        [row.id]
      );
      await sendStatusEmailForPair(row.id, "active");
      return sendHtml(
        res,
        "Thank you. Both sides have accepted – the contract is now active."
      );
    }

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
