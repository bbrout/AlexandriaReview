// backend/routes/authorRoutes.js
require("dotenv").config();

const express = require("express");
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
      res.json({ orcid_id: data.orcid });
    } else {
      console.error("ORCID token exchange error:", data);
      res.status(500).json({ error: "Failed to exchange ORCID code" });
    }
  } catch (err) {
    console.error("Exchange failed:", err);
    res.status(500).json({ error: "ORCID exchange error" });
  }
});

// Still inside authorRoutes.js
const db = require("../db"); // adjust as needed

router.post("/api/register-author", (req, res) => {
  const { wallet, orcid_id } = req.body;

  if (!wallet || !orcid_id) {
    return res.status(400).json({ success: false, message: "Missing wallet or ORCID" });
  }

  const sql = "INSERT OR IGNORE INTO authors (wallet, orcid_id, registered_at) VALUES (?, ?, datetime('now'))";
  db.run(sql, [wallet, orcid_id], function (err) {
    if (err) {
      console.error("DB insert error:", err.message);
      return res.status(500).json({ success: false, message: "Database error" });
    }

    if (this.changes === 0) {
      return res.status(400).json({ success: false, message: "Wallet already registered" });
    }

    res.json({ success: true });
  });
});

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
      res.json({ orcid_id: data.orcid });
    } else {
      console.error("ORCID token exchange error:", data);
      res.status(500).json({ error: "Failed to exchange ORCID code" });
    }
  } catch (err) {
    console.error("Exchange failed:", err);
    res.status(500).json({ error: "ORCID exchange error" });
  }
});

module.exports = router;
