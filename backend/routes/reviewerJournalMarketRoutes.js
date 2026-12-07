// backend/routes/reviewerJournalMarketRoutes.js
import express from "express";
import { runJournalMarketSummary } from "../lib/marketCore.js";

/**
 * Mounted in server.js as:
 *   app.use("/api/market", reviewerJournalMarketRoutes(db, { sendMail, BASE_URL }));
 *
 * So this router's "/journal/:journalId/summary" becomes:
 *   GET /api/market/journal/:journalId/summary
 */

export default function reviewerJournalMarketRoutes(dbPool, deps = {}) {
  const { sendMail, BASE_URL } = deps;
  const router = express.Router();

  // We let marketCore normalize promise vs callback via getPromiseDb,
  // so we can pass dbPool straight through.
  const db = dbPool;

  // Only allow calls from a library session
  function ensureLibrarySession(req, res, next) {
    if (!req.session || !req.session.libraryId) {
      return res
        .status(401)
        .json({ ok: false, error: "unauthorized_library" });
    }
    next();
  }

  // GET /api/market/journal/:journalId/summary
  router.get(
    "/journal/:journalId/summary",
    ensureLibrarySession,
    async (req, res) => {
      const journalId = String(req.params.journalId || "");

      if (!/^[1-9][0-9]*$/.test(journalId)) {
        return res
          .status(400)
          .json({ ok: false, error: "invalid_journal_id" });
      }

      try {
        const [owned] = await dbPool.promise().query(
          `SELECT id
           FROM journals
           WHERE id = ?
             AND library_id = ?
             AND status IN ('draft', 'active')`,
          [journalId, req.session.libraryId]
        );

        if (owned.length !== 1) {
          return res.status(404).json({
            ok: false,
            error: "journal_not_found_or_not_owned"
          });
        }

        const summary = await runJournalMarketSummary(db, journalId, {
          sendMail,
          BASE_URL,
        });
        return res.json(summary);
      } catch (err) {
        console.error("[MARKET] /journal/:id/summary error", err);
        return res
          .status(500)
          .json({ ok: false, error: "server_error" });
      }
    }
  );

  return router;
}
