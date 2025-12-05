// backend/routes/proposalsRoutes.js
import express from "express";

export default function proposalsRouter(dbPool) {
  const db = dbPool.promise();
  const router = express.Router();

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
  </head>
  <body>
    <p>${message}</p>
  </body>
</html>`
      );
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
