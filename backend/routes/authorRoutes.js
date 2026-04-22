// backend/routes/authorRoutes.js
import dotenv from "dotenv";
import express from "express";
import fetch from "node-fetch";

dotenv.config();

export default function authorRoutes(db) {
  const router = express.Router();

  router.post("/api/orcid-exchange", async (req, res) => {
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({ error: "Missing ORCID code" });
    }

    try {
      const params = new URLSearchParams();
      params.append("client_id", process.env.ORCID_CLIENT_ID);
      params.append("client_secret", process.env.ORCID_CLIENT_SECRET);
      params.append("grant_type", "authorization_code");
      params.append("code", code);
      params.append("redirect_uri", process.env.ORCID_REDIRECT_URI);

      const response = await fetch("https://orcid.org/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params,
      });

      const data = await response.json();

      if (data.orcid) {
        return res.json({ orcid_id: data.orcid });
      }

      console.error("ORCID token exchange error:", data);
      return res.status(500).json({ error: "Failed to exchange ORCID code" });
    } catch (err) {
      console.error("Exchange failed:", err);
      return res.status(500).json({ error: "ORCID exchange error" });
    }
  });

  router.post("/api/register-author", (req, res) => {
    const { wallet, orcid_id } = req.body;

    if (!wallet || !orcid_id) {
      return res.status(400).json({
        success: false,
        message: "Missing wallet or ORCID",
      });
    }

    const sql = `
      INSERT INTO authors (wallet, orcid_id, date_registered)
      VALUES (?, ?, NOW())
    `;

    db.query(sql, [wallet, orcid_id], (err, result) => {
      if (err) {
        if (err.code === "ER_DUP_ENTRY") {
          return res.status(400).json({
            success: false,
            message: "Wallet or ORCID already registered",
          });
        }

        console.error("DB insert error:", err.message, err);
        return res.status(500).json({
          success: false,
          message: "Database error",
        });
      }

      return res.json({
        success: true,
        author_id: result.insertId,
      });
    });
  });

  return router;
}
