// backend/routes/reviewerJournalMarketRoutes.js
import express from "express";
import { runJournalMarketSummary } from "../lib/marketCore.js";

/**
 * Mounted in server.js as:
 *   app.use("/api/market", reviewerJournalMarketRoutes(db));
 *
 * So this router's "/journal/:journalId/summary" becomes:
 *   GET /api/market/journal/:journalId/summary
 */
export default function reviewerJournalMarketRoutes(dbPool) {
  const router = express.Router();
  const db = dbPool.promise(); // promise-based wrapper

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
      const journalId = Number(req.params.journalId) || 0;
      if (!Number.isFinite(journalId) || journalId <= 0) {
        return res
          .status(400)
          .json({ ok: false, error: "invalid_journal_id" });
      }

      try {
        const summary = await runJournalMarketSummary(db, journalId);
        // runJournalMarketSummary returns { ok:true, ... }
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
