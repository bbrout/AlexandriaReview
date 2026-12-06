import { requireTrustedOrigin } from "../lib/services/wallet-authorization.js";
// backend/routes/authorTermsRoutes.js
import express from "express";

const ZERO_ETH = "0.000000000000000000";

export default function authorTermsRoutes(db, deps = {}) {
  const requireAuthor = deps.walletAuthorization.requireIdentity(
    "author",
    { walletFrom: req => req.params.wallet }
  );
  const router = express.Router();

  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );

  async function getAuthorByWallet(wallet) {
    const rows = await q(
      `SELECT id, wallet, orcid_id FROM authors WHERE wallet = ?`,
      [wallet]
    );
    return rows[0] || null;
  }

  router.get("/api/author/terms/:wallet", requireAuthor, async (req, res) => {
    try {
      const wallet = String(req.params.wallet || "").toLowerCase().trim();
      const author = await getAuthorByWallet(wallet);

      if (!author) {
        return res.status(404).json({ success: false, message: "Author not found" });
      }

      if (String(author.id) !== String(req.walletIdentity.id)) {
        return res.status(403).json({
          success: false,
          message: "Authenticated author mismatch"
        });
      }

      let rows = await q(
        `SELECT *
         FROM author_terms
         WHERE author_id = ?
         LIMIT 1`,
        [author.id]
      );

      if (!rows.length) {
        await q(
          `INSERT INTO author_terms
           (author_id, default_opening_bid_eth, max_deposit_gas_eth, max_withdrawal_gas_eth, active)
           VALUES (?, ?, ?, ?, 1)`,
          [author.id, ZERO_ETH, ZERO_ETH, ZERO_ETH]
        );

        rows = await q(
          `SELECT *
           FROM author_terms
           WHERE author_id = ?
           LIMIT 1`,
          [author.id]
        );
      }

      res.json({
        success: true,
        author_id: author.id,
        terms: rows[0],
      });
    } catch (err) {
      console.error("[author terms get]", err);
      res.status(500).json({ success: false, message: "Failed to load author terms" });
    }
  });

  router.post("/api/author/terms/:wallet", requireTrustedOrigin, requireAuthor, async (req, res) => {
    try {
      const wallet = String(req.params.wallet || "").toLowerCase().trim();
      const author = await getAuthorByWallet(wallet);

      if (!author) {
        return res.status(404).json({ success: false, message: "Author not found" });
      }

      if (String(author.id) !== String(req.walletIdentity.id)) {
        return res.status(403).json({
          success: false,
          message: "Authenticated author mismatch"
        });
      }

      const {
        default_opening_bid_eth = ZERO_ETH,
        max_deposit_gas_eth = ZERO_ETH,
        max_withdrawal_gas_eth = ZERO_ETH,
        active = 1,
      } = req.body || {};

      await q(
        `INSERT INTO author_terms
         (author_id, default_opening_bid_eth, max_deposit_gas_eth, max_withdrawal_gas_eth, active)
        VALUES (?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
         default_opening_bid_eth = VALUES(default_opening_bid_eth),
         max_deposit_gas_eth = VALUES(max_deposit_gas_eth),
         max_withdrawal_gas_eth = VALUES(max_withdrawal_gas_eth),
         active = VALUES(active)`,
       [
         author.id,
         default_opening_bid_eth,
         max_deposit_gas_eth,
         max_withdrawal_gas_eth,
         active ? 1 : 0,
       ]
      );

      res.json({ success: true, message: "Author terms saved" });
    } catch (err) {
      console.error("[author terms save]", err);
      res.status(500).json({ success: false, message: "Failed to save author terms" });
    }
  });

  return router;
}
