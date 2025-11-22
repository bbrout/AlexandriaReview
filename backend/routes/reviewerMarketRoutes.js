// backend/routes/reviewerMarketRoutes.js (or similar)

import express from "express";
import { pool } from "../db.js"; // adjust to your actual db import

const router = express.Router();

// Simple middleware – use your real auth/guard if you already have one
function requireReviewerSession(req, res, next) {
  const reviewerId = req.session?.reviewerId;
  if (!reviewerId) {
    return res.status(401).json({ error: "Reviewer not in session" });
  }
  next();
}

// DELETE /api/reviewer/market-bid
router.delete("/market-bid", requireReviewerSession, async (req, res) => {
  try {
    const reviewerId = req.session.reviewerId;

    const [result] = await pool.query(
      "DELETE FROM reviewer_market_bids WHERE reviewer_id = ?",
      [reviewerId]
    );

    if (result.affectedRows === 0) {
      // No active bid to remove
      return res.status(404).json({
        ok: false,
        message: "No active reviewer market bid found to delete",
      });
    }

    return res.json({
      ok: true,
      message: "You have been withdrawn from the reviewer market.",
    });
  } catch (err) {
    console.error("Error deleting reviewer market bid:", err);
    return res.status(500).json({
      ok: false,
      error: "Failed to delete reviewer market bid",
    });
  }
});

export default router;
