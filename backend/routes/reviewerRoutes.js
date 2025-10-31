// backend/routes/reviewerRoutes.js
import express from "express";
import crypto from "crypto";
import fetch from "node-fetch"; // Node ≤18; for Node 18+ you can use global fetch

const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || "").trim());
const normAddr = (w) => String(w || "").trim().toLowerCase();
const nicknameOK = (s) => {
  const v = String(s || "").trim();
  return v.length >= 2 && v.length <= 32 && /^[a-zA-Z0-9._-]+$/.test(v);
};

export default function reviewerRouter(db) {
  // ---- ORCID config (read after dotenv has run in server.js) ----
  const ORCID_CLIENT_ID     = process.env.ORCID_CLIENT_ID || "";
  const ORCID_CLIENT_SECRET = process.env.ORCID_CLIENT_SECRET || "";
  const ORCID_AUTH_URL      = process.env.ORCID_AUTH_URL || "https://orcid.org/oauth/authorize";
  const ORCID_TOKEN_URL     = process.env.ORCID_TOKEN_URL || "https://orcid.org/oauth/token";

  // IMPORTANT: default to the **frontend** callback you registered with ORCID
  const REVIEWER_REDIRECT =
    process.env.ORCID_REVIEWER_REDIRECT_URI ||
    "https://www.alexandriareview.org/reviewer/reviewer-orcid-callback";

  const router = express.Router();

  // --- GET /api/check-reviewer/:wallet --------------------------------------
  router.get("/check-reviewer/:wallet", async (req, res) => {
    try {
      const wallet = normAddr(req.params.wallet || "");
      if (!isEth(wallet)) {
        return res.status(400).json({ error: "Invalid wallet address." });
      }

      const [rows] = await db
        .promise()
        .query(
          `SELECT wallet_address AS wallet, orcid_id, nickname, registered_at
           FROM reviewers WHERE wallet_address = ? LIMIT 1`,
          [wallet]
        );

      if (!rows?.length) return res.status(404).json({ exists: false });

      const r = rows[0];
      return res.json({
        exists: true,
        orcidId: r.orcid_id || null,
        registered_at: r.registered_at || null,
        nickname: r.nickname || null,
      });
    } catch (e) {
      console.error("check-reviewer error", e);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // --- GET /api/reviewer/orcid/login ----------------------------------------
  // Builds the ORCID authorize URL and returns { url }. Requires ?wallet=&nickname=
  router.get("/reviewer/orcid/login", async (req, res) => {
    try {
      const { wallet: wIn = "", nickname: nIn = "" } = req.query || {};
      const wallet = normAddr(wIn);
      const nickname = String(nIn || "").trim();

      console.log(
        "[REQ] GET /api/reviewer/orcid/login wallet=%s nickname=%s",
        wallet,
        nickname
      );

      if (!isEth(wallet)) {
        return res.status(400).json({ error: "Invalid wallet address." });
      }
      if (!nicknameOK(nickname)) {
        return res.status(400).json({ error: "Invalid nickname format." });
      }
      if (!ORCID_CLIENT_ID) {
        return res
          .status(500)
          .json({ error: "ORCID_CLIENT_ID is not configured on the server." });
      }

      // CSRF state
      const state = crypto.randomBytes(16).toString("hex");
      req.session ??= {};
      req.session.orcidState = state;
      req.session.orcidFlow = {
        role: "reviewer",
        wallet,
        nickname,
        createdAt: Date.now(),
      };

      const params = new URLSearchParams({
        client_id: ORCID_CLIENT_ID,
        response_type: "code",
        scope: "openid",
        redirect_uri: REVIEWER_REDIRECT, // must match ORCID app config
        state,
      });
      const url = `${ORCID_AUTH_URL}?${params.toString()}`;
      return res.json({ url });
    } catch (e) {
      console.error("reviewer/orcid/login error", e);
      return res.status(500).json({ error: "Server error" });
    }
  });

  // --- (Optional legacy) GET /api/reviewer/orcid/callback -------------------
  // You’re using the frontend callback, so this is kept as a gentle stub.
  router.get("/reviewer/orcid/callback", async (_req, res) => {
    return res
      .status(410)
      .json({ error: "Use frontend callback /reviewer/reviewer-orcid-callback" });
  });

  // --- POST /api/reviewer/orcid/exchange ------------------------------------
  // Frontend posts { code, state } here. We validate state, exchange the code,
  // extract ORCID iD, then upsert the reviewer.
  router.post("/reviewer/orcid/exchange", async (req, res) => {
    try {
      const { code, state } = req.body || {};
      if (!code || !state) {
        return res.status(400).json({ ok: false, error: "missing_code_or_state" });
      }

      if (!req.session?.orcidState || state !== req.session.orcidState) {
        return res.status(400).json({ ok: false, error: "invalid_state" });
      }

      const flow = req.session.orcidFlow || {};
      const wallet = normAddr(flow.wallet || "");
      const nickname = flow.nickname || null;

      if (!isEth(wallet)) {
        return res.status(400).json({ ok: false, error: "invalid_wallet_in_session" });
      }
      if (!ORCID_CLIENT_ID || !ORCID_CLIENT_SECRET) {
        return res.status(500).json({ ok: false, error: "orcid_server_not_configured" });
      }

      // Exchange the code with ORCID
      const form = new URLSearchParams({
        client_id: ORCID_CLIENT_ID,
        client_secret: ORCID_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: REVIEWER_REDIRECT, // MUST match the authorize() redirect
      });

      const tokenResp = await fetch(ORCID_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
      });

      let data = null;
      try {
        data = await tokenResp.json();
      } catch {
        // non-JSON: capture brief preview
        const txt = await tokenResp.text();
        return res.status(502).json({
          ok: false,
          error: "token_exchange_non_json",
          preview: txt.slice(0, 200),
        });
      }

      if (!tokenResp.ok) {
        return res
          .status(502)
          .json({ ok: false, error: "token_exchange_failed", detail: data });
      }

      // Extract ORCID iD
      let orcidId = data.orcid || null;
      if (!orcidId && data.id_token) {
        try {
          const [, payloadB64] = String(data.id_token).split(".");
          const json = JSON.parse(
            Buffer.from(
              payloadB64.replace(/-/g, "+").replace(/_/g, "/"),
              "base64"
            ).toString("utf8")
          );
          orcidId = json.sub || null;
        } catch {
          // ignore
        }
      }
      if (!orcidId) {
        return res
          .status(500)
          .json({ ok: false, error: "could_not_extract_orcid", raw: data });
      }

      // Upsert reviewer (MySQL)
      // REQUIREMENT: reviewers.wallet_address must be UNIQUE for this to work as a proper upsert.
      const [result] = await db
        .promise()
        .query(
          `INSERT INTO reviewers (wallet_address, orcid_id, nickname, registered_at, is_active)
           VALUES (?, ?, ?, NOW(), 1)
           ON DUPLICATE KEY UPDATE
             orcid_id = VALUES(orcid_id),
             nickname  = COALESCE(VALUES(nickname), nickname),
             is_active = 1`,
          [wallet, orcidId, nickname]
        );

      // Clean one-time state
      req.session.orcidState = null;
      req.session.orcidFlow = null;

      return res.json({
        ok: true,
        wallet,
        orcidId,
        nickname,
        db_affected_rows: result?.affectedRows ?? 0,
      });
    } catch (e) {
      console.error("orcid/exchange error", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  return router;
}
