// backend/routes/reviewerRoutes.js
import express from "express";
import crypto from "crypto";
import { verifyMessage } from "ethers";
import fetch from "node-fetch"; // Node ≤18; for Node 18+ you can use global fetch
import { clearSegmentForCodes } from "../lib/marketCore.js";
import { subjectsCompatible } from "../lib/subjectCompatibility.js";
import { runAuthorReviewerMarketMaker } from "../lib/authorReviewerMarketCore.js";

const isEth = (w) => /^0x[0-9a-fA-F]{40}$/.test(String(w || "").trim());
const normAddr = (w) => String(w || "").trim().toLowerCase();
const nicknameOK = (s) => {
  const v = String(s || "").trim();
  return v.length >= 2 && v.length <= 32 && /^[a-zA-Z0-9._-]+$/.test(v);
};

export default function reviewerRouter(db, deps = {}) {
  const { sendMail, BASE_URL } = deps;

  // ---- ORCID config (read after dotenv has run in server.js) ----
  const ORCID_CLIENT_ID     = process.env.ORCID_CLIENT_ID || "";
  const ORCID_CLIENT_SECRET = process.env.ORCID_CLIENT_SECRET || "";
  const ORCID_AUTH_URL      = process.env.ORCID_AUTH_URL || "https://orcid.org/oauth/authorize";
  const ORCID_TOKEN_URL     = process.env.ORCID_TOKEN_URL || "https://orcid.org/oauth/token";

  const dbp = db.promise();  // promise-style for marketCore

  // IMPORTANT: default to the **frontend** callback you registered with ORCID
  const REVIEWER_REDIRECT =
    process.env.ORCID_REVIEWER_REDIRECT_URI ||
    "https://www.alexandriareview.org/reviewer/reviewer-orcid-callback";

  const router = express.Router();

  function requireReviewerSession(req, res, next) {
    const reviewerId = req.session?.reviewerId;
    if (!reviewerId) {
      return res.status(401).json({ ok: false, error: "unauthorized" });
    }
    next();
  }

  // simple promise wrapper around db.query
  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );


  // Require a logged-in reviewer; we expect reviewerId in the session
  function requireReviewer(req, res, next) {
    const rid =
      req.session?.reviewerId ??
      req.session?.reviewer_id ??
      null;

    if (!rid) {
      return res.status(401).json({ error: "unauthorized" });
    }

    req.reviewerId = rid;
    next();
  }

// --- Helper: load proposal row for this reviewer ---------------------------------
async function loadProposalForReviewer(proposalId, reviewerId) {
  const rows = await q(
    `
    SELECT
      id,
      reviewer_id,
      journal_id,
      agreed_percent,
      status,
      status_reason,
      created_at,
      proposal_expires_at
    FROM reviewer_journal_blacklist
    WHERE id = ?
      AND reviewer_id = ?
      AND released_at IS NULL
    LIMIT 1
    `,
    [proposalId, reviewerId]
  );
  return rows[0] || null;
}




// --- GET /api/check-reviewer/:wallet --------------------------------------
router.get("/check-reviewer/:wallet", async (req, res) => {
  try {
    const wallet = normAddr(req.params.wallet || "");

    if (!isEth(wallet)) {
      return res.status(400).json({
        exists: false,
        error: "Invalid wallet address.",
      });
    }

    const [rows] = await db.promise().query(
      `SELECT
         wallet_address AS wallet,
         orcid_id,
         nickname,
         email,
         email_verified,
         email_verified_at,
         registered_at
       FROM reviewers
       WHERE wallet_address = ?
       LIMIT 1`,
      [wallet]
    );

    if (!rows || !rows.length) {
      return res.status(404).json({ exists: false });
    }

    const r = rows[0];

    return res.json({
      exists: true,
      wallet: r.wallet || wallet,
      orcidId: r.orcid_id || null,
      nickname: r.nickname || null,
      email: r.email || "",
      emailVerified: !!r.email_verified,
      emailVerifiedAt: r.email_verified_at || null,
      registered_at: r.registered_at || null,
    });
  } catch (e) {
    console.error("check-reviewer error", e);
    return res.status(500).json({
      exists: false,
      error: "Server error",
    });
  }
});

// --- POST /api/reviewer/email/request-verification -------------------------
router.post("/reviewer/email/request-verification", async (req, res) => {
  try {
    const wallet = normAddr(req.body?.wallet || "");
    const reviewerEmail = String(req.body?.email || "").trim().toLowerCase();

    if (!isEth(wallet) || !reviewerEmail || !reviewerEmail.includes("@")) {
      return res.status(400).json({
        ok: false,
        error: "wallet_and_valid_email_required",
      });
    }

    const existingEmail = await q(
      `SELECT id
       FROM reviewers
       WHERE email = ?
         AND wallet_address <> ?
       LIMIT 1`,
      [reviewerEmail, wallet]
    );

    if (existingEmail.length) {
      return res.status(409).json({
        ok: false,
        error: "email_already_registered",
        message: "This email is already registered to another reviewer.",
      });
    }

    const token = crypto.randomBytes(32).toString("hex");

    const result = await q(
      `UPDATE reviewers
       SET email = ?,
           email_verify_token = ?,
           email_verified = 0,
           email_verified_at = NULL
       WHERE wallet_address = ?`,
      [reviewerEmail, token, wallet]
    );

    if (!result.affectedRows) {
      return res.status(404).json({
        ok: false,
        error: "reviewer_not_found",
      });
    }

    const API_BASE_URL =
      process.env.API_BASE_URL || "https://ar-api.alexandriareview.org";

    const verifyUrl =
      `${API_BASE_URL}/api/reviewer/email/verify?token=${token}`;

    await sendMail(
      reviewerEmail,
      "Alexandria Review – Verify your reviewer email",
      [
        "Please verify your reviewer email for Alexandria Review.",
        "",
        verifyUrl,
        "",
        "Sincerely,",
        "Alexandria Review",
      ].join("\n")
    );

    return res.json({ ok: true });
  } catch (e) {
    console.error("POST /reviewer/email/request-verification error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

// --- GET /api/reviewer/email/verify ----------------------------------------
router.get("/reviewer/email/verify", async (req, res) => {
  try {
    const token = String(req.query.token || "").trim();

    if (!token) {
      return res.status(400).send("Missing token.");
    }

    const result = await q(
      `UPDATE reviewers
       SET email_verified = 1,
           email_verified_at = NOW(),
           email_verify_token = NULL
       WHERE email_verify_token = ?`,
      [token]
    );

    if (!result.affectedRows) {
      return res.status(400).send("Invalid or expired verification token.");
    }

    return res.send("Reviewer email verified. You may close this window.");
  } catch (e) {
    console.error("GET /reviewer/email/verify error:", e);
    return res.status(500).send("Server error.");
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
  router.get("/reviewer/orcid/callback", async (_req, res) => {
    return res
      .status(410)
      .json({ error: "Use frontend callback /reviewer/reviewer-orcid-callback" });
  });

  // --- POST /api/reviewer/orcid/exchange ------------------------------------
// --- POST /api/reviewer/orcid/exchange ------------------------------------
// Frontend posts { code, state } here. We validate state, exchange the code,
// extract ORCID iD, then upsert the reviewer and attach reviewerId to session.
router.post("/reviewer/orcid/exchange", async (req, res) => {
  try {
    const { code, state } = req.body || {};
    if (!code || !state) {
      return res
        .status(400)
        .json({ ok: false, error: "missing_code_or_state" });
    }

    if (!req.session?.orcidState || state !== req.session.orcidState) {
      return res.status(400).json({ ok: false, error: "invalid_state" });
    }

    const flow = req.session.orcidFlow || {};
    const wallet = normAddr(flow.wallet || "");
    const nickname = flow.nickname || null;

    if (!isEth(wallet)) {
      return res
        .status(400)
        .json({ ok: false, error: "invalid_wallet_in_session" });
    }
    if (!ORCID_CLIENT_ID || !ORCID_CLIENT_SECRET) {
      return res
        .status(500)
        .json({ ok: false, error: "orcid_server_not_configured" });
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

// Explicit duplicate checks. Do NOT upsert reviewer identity.
const [walletRows] = await db.promise().query(
  `SELECT id FROM reviewers WHERE wallet_address = ? LIMIT 1`,
  [wallet]
);

if (walletRows.length) {
  return res.status(409).json({
    ok: false,
    error: "wallet_already_registered",
    message: "This wallet is already registered as a reviewer.",
  });
}

const [orcidRows] = await db.promise().query(
  `SELECT id FROM reviewers WHERE orcid_id = ? LIMIT 1`,
  [orcidId]
);

if (orcidRows.length) {
  return res.status(409).json({
    ok: false,
    error: "orcid_already_registered",
    message: "This ORCID is already registered as a reviewer.",
  });
}

const [nickRows] = await db.promise().query(
  `SELECT id FROM reviewers WHERE nickname = ? LIMIT 1`,
  [nickname]
);

if (nickRows.length) {
  return res.status(409).json({
    ok: false,
    error: "nickname_already_taken",
    message: "This reviewer nickname is already taken.",
  });
}



const [result] = await db.promise().query(
  `INSERT INTO reviewers
     (wallet_address, orcid_id, nickname, registered_at, is_active)
   VALUES
     (?, ?, ?, NOW(), 1)`,
  [wallet, orcidId, nickname]
);

    // Look up the numeric reviewer ID we just inserted/updated
    const [rows2] = await db
      .promise()
      .query(
        `SELECT id, wallet_address, orcid_id, nickname
         FROM reviewers
         WHERE wallet_address = ?
         LIMIT 1`,
        [wallet]
      );

    const reviewerId = rows2?.[0]?.id || null;

    // Attach reviewerId to the session so market routes can use it
    if (reviewerId) {
      req.session ??= {};
      req.session.reviewerId = reviewerId;

      if (process.env.DEBUG_API === "1") {
        console.log("[REVIEWER SESSION SET]", {
          sessionID: req.sessionID,
          reviewerId,
          wallet,
        });
      }
    }

    // Clean one-time state
    req.session.orcidState = null;
    req.session.orcidFlow = null;

    return res.json({
      ok: true,
      wallet,
      orcidId,
      nickname,
      reviewerId,
      db_affected_rows: result?.affectedRows ?? 0,
    });
  } catch (e) {
    console.error("orcid/exchange error", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});


  // --- GET /api/reviewer/profile/:wallet -------------------------------
  // --- GET /api/reviewer/profile/:wallet -------------------------------
  // Look up reviewer by wallet (case-insensitive) and stash reviewerId in session
  router.get("/reviewer/profile/:wallet", async (req, res) => {
    try {
      const walletRaw = req.params.wallet || "";
      const wallet = normAddr(walletRaw);

      if (!isEth(wallet)) {
        return res
          .status(400)
          .json({ ok: false, error: "Invalid wallet address." });
      }

      const [rows] = await db
        .promise()
        .query(
          `SELECT id, nickname, wallet_address, orcid_id, registered_at, is_active
           FROM reviewers
           WHERE wallet_address = ?
           LIMIT 1`,
          [wallet]
        );

      if (!rows || !rows.length) {
        return res
          .status(404)
          .json({ ok: false, error: "Reviewer not found" });
      }

      const reviewer = rows[0];

      // Try to stash reviewerId in the session for requireReviewer()
      try {
        if (req.session) {
          req.session.reviewerId = reviewer.id;
        }
      } catch (sessErr) {
        console.warn(
          "GET /reviewer/profile: could not persist reviewerId in session",
          sessErr
        );
      }

      return res.json({ ok: true, reviewer });
    } catch (e) {
      console.error("GET /reviewer/profile error", e);
      return res
        .status(500)
        .json({ ok: false, error: "Server error" });
    }
  });

  // --- GET /api/reviewer/terms/:reviewerId -------------------------------
  router.get("/reviewer/terms/:reviewerId", async (req, res) => {
    try {
      const reviewerId = Number(req.params.reviewerId || 0);
      if (!Number.isInteger(reviewerId) || reviewerId <= 0) {
        return res
          .status(400)
          .json({ ok: false, error: "Invalid reviewerId parameter" });
      }

      // Determine whether reviewer terms must be read-only.
      const [marketRows] = await db.promise().query(
        `SELECT
           EXISTS (
             SELECT 1 FROM reviewer_market_bids
             WHERE reviewer_id = ?
           ) AS journal_bid,
           EXISTS (
             SELECT 1 FROM reviewer_author_asks
             WHERE reviewer_id = ?
           ) AS author_ask`,
        [reviewerId, reviewerId]
      );

      const termsReadOnly = Boolean(
        marketRows[0].journal_bid || marketRows[0].author_ask
      );

      const [rows] = await db
        .promise()
        .query(
          `
          SELECT *
          FROM reviewer_terms
          WHERE reviewer_id = ?
          ORDER BY version DESC, id DESC
          LIMIT 1
          `,
          [reviewerId]
        );

      if (!rows || !rows.length) {
        return res.json({ ok: true, terms: null, termsReadOnly });
      }

      return res.json({ ok: true, terms: rows[0], termsReadOnly });
    } catch (e) {
      console.error("GET /reviewer/terms/:reviewerId error", e);
      return res.status(500).json({ ok: false, error: "Server error" });
    }
  });

  // --- POST /api/reviewer/terms ------------------------------------------
  router.post("/reviewer/terms", requireReviewer, async (req, res) => {
    try {
      const {
        reviewer_id,
        percent_to_journal,
        turnaround_days,
        max_revisions,
        starting_ask_eth,
        max_gas_price_gwei,
        class_code,
        division_code,
        section_codes = [],
      } = req.body || {};

      console.log("[TERMS POST] body =", req.body);

      const reviewerId = Number(reviewer_id || 0);
      if (!Number.isInteger(reviewerId) || reviewerId <= 0) {
        return res.status(400).json({ ok: false, error: "Invalid reviewer_id" });
      }

      if (reviewerId !== Number(req.reviewerId)) {
        return res.status(403).json({
          ok: false,
          error: "reviewer_id_mismatch",
        });
      }

      // Ensure reviewer exists and has ORCID
      const [revRows] = await db
        .promise()
        .query(
          `SELECT id, nickname, orcid_id
           FROM reviewers
           WHERE id = ?
           LIMIT 1`,
          [reviewerId]
        );

      if (!revRows || !revRows.length) {
        return res.status(404).json({ ok: false, error: "Reviewer not found" });
      }
      if (!revRows[0].orcid_id) {
        return res
          .status(400)
          .json({ ok: false, error: "Reviewer has no ORCID ID" });
      }

      // Terms cannot change while the reviewer has an outstanding
      // journal-market bid or author-market ask.
      const [marketRows] = await db.promise().query(
        `SELECT
           EXISTS (
             SELECT 1 FROM reviewer_market_bids
             WHERE reviewer_id = ?
           ) AS journal_bid,
           EXISTS (
             SELECT 1 FROM reviewer_author_asks
             WHERE reviewer_id = ?
           ) AS author_ask`,
        [reviewerId, reviewerId]
      );

      if (marketRows[0].journal_bid || marketRows[0].author_ask) {
        return res.status(409).json({
          ok: false,
          error: "outstanding_market_offer",
          message: "Withdraw your outstanding market offers before changing reviewer terms.",
        });
      }

      // Numeric parsing
      const pct    = Number(percent_to_journal);
      const tDays  = Number(turnaround_days);
      const maxRev = Number(max_revisions || 1);
      const ask    = Number(starting_ask_eth);
      const gas    = max_gas_price_gwei != null ? Number(max_gas_price_gwei) : 50;

      if (
        Number.isNaN(pct) || pct < 0 || pct > 50 ||
        !Number.isInteger(tDays) || tDays < 1 || tDays > 90 ||
        !Number.isInteger(maxRev) || maxRev < 1 || maxRev > 5 ||
        Number.isNaN(ask) || ask <= 0 ||
        Number.isNaN(gas) || gas <= 0
      ) {
        return res
          .status(400)
          .json({ ok: false, error: "Invalid numeric terms fields" });
      }

      if (!class_code || !division_code) {
        return res
          .status(400)
          .json({ ok: false, error: "Missing class_code or division_code" });
      }

      // Next version number
      const [verRows] = await db
        .promise()
        .query(
          `SELECT MAX(version) AS v
           FROM reviewer_terms
           WHERE reviewer_id = ?`,
          [reviewerId]
        );
      const nextVersion = (verRows[0]?.v || 0) + 1;

      // Map up to 5 section codes to columns
      const arr = Array.isArray(section_codes)
        ? section_codes.slice(0, 5)
        : [];
      const s1 = arr[0] || null;
      const s2 = arr[1] || null;
      const s3 = arr[2] || null;
      const s4 = arr[3] || null;
      const s5 = arr[4] || null;

      const [result] = await db
        .promise()
        .query(
          `
          INSERT INTO reviewer_terms
          (
            reviewer_id, version,
            percent_to_journal, turnaround_days, max_revisions,
            starting_ask_eth, class_code, division_code,
            section_code1, section_code2, section_code3, section_code4, section_code5,
            max_gas_price_gwei, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
          `,
          [
            reviewerId,
            nextVersion,
            pct,
            tDays,
            maxRev,
            ask,
            class_code,
            division_code,
            s1,
            s2,
            s3,
            s4,
            s5,
            gas,
          ]
        );

      const insertId = result.insertId;
      const [rows] = await db
        .promise()
        .query(
          `SELECT *
           FROM reviewer_terms
           WHERE id = ?
           LIMIT 1`,
          [insertId]
        );

      return res.json({ ok: true, terms: rows[0] || null });
    } catch (e) {
      console.error("POST /reviewer/terms error", e);
      return res.status(500).json({ ok: false, error: "Server error" });
    }
  });

  // --- GET /api/reviewer/market/bid -----------------------------------------
  router.get("/reviewer/market/bid", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;
      if (!reviewerId) {
        return res.status(401).json({ error: "unauthorized" });
      }

      const rows = await q(
        `SELECT reviewer_id, percent_to_journal, max_gas_price_gwei,
                class_code, division_code,
                section_code1, section_code2, section_code3, section_code4, section_code5,
                created_at
           FROM reviewer_market_bids
          WHERE reviewer_id = ?
          LIMIT 1`,
        [reviewerId]
      );

      if (!rows.length) {
        return res.json({ ok: true, inMarket: false, bid: null });
      }

      const b = rows[0];
      return res.json({
        ok: true,
        inMarket: true,
        bid: {
          reviewer_id: b.reviewer_id,
          percent_to_journal: b.percent_to_journal,
          max_gas_price_gwei: b.max_gas_price_gwei,
          class_code: b.class_code,
          division_code: b.division_code,
          section_code1: b.section_code1,
          section_code2: b.section_code2,
          section_code3: b.section_code3,
          section_code4: b.section_code4,
          section_code5: b.section_code5,
          created_at: b.created_at,
        },
      });
    } catch (e) {
      console.error("GET /reviewer/market/bid error:", e);
      return res.status(500).json({ error: "server_error" });
    }
  });

  // --- POST /api/reviewer/market/bid ----------------------------------------
  // Uses the latest reviewer_terms row for this reviewer and republishes it
  // into reviewer_market_bids.
  router.post("/reviewer/market/bid", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;
      if (!reviewerId) {
        return res.status(401).json({ error: "unauthorized" });
      }

      // get the latest terms for this reviewer
      const termsRows = await q(
        `SELECT
           percent_to_journal,
           max_gas_price_gwei,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5
         FROM reviewer_terms
         WHERE reviewer_id = ?
         ORDER BY version DESC, id DESC
         LIMIT 1`,
        [reviewerId]
      );

      if (!termsRows.length) {
        return res.status(400).json({ error: "no_terms_found" });
      }

      const t = termsRows[0];

      // ensure only one active bid per reviewer:
      await q("DELETE FROM reviewer_market_bids WHERE reviewer_id = ?", [
        reviewerId,
      ]);

      await q(
        `INSERT INTO reviewer_market_bids
           (reviewer_id,
            percent_to_journal,
            max_gas_price_gwei,
            class_code,
            division_code,
            section_code1,
            section_code2,
            section_code3,
            section_code4,
            section_code5,
            created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          reviewerId,
          t.percent_to_journal,
          t.max_gas_price_gwei,
          t.class_code,
          t.division_code,
          t.section_code1,
          t.section_code2,
          t.section_code3,
          t.section_code4,
          t.section_code5,
        ]
      );

      // 🔁 NEW: clear this classification segment after posting bid
      await clearSegmentForCodes(dbp, t.class_code, t.division_code, { sendMail, BASE_URL });

await ensureReviewerSelfAuthorBlacklist(reviewerId);
const marketResult = await runAuthorReviewerMarketMaker(db, {
  sendMail,
  BASE_URL,
});
      return res.json({ ok: true, market: marketResult, });
    } catch (e) {
      console.error("POST /reviewer/market/bid error:", e);
      return res.status(500).json({ error: "server_error" });
    }
  });

// --- PUT /api/reviewer/market/bid -----------------------------------------
// Directly update the current reviewer_market_bids row (e.g. percent_to_journal)
router.put("/reviewer/market/bid", requireReviewer, async (req, res) => {
  try {
    const reviewerId = req.reviewerId;
    if (!reviewerId) {
      return res.status(401).json({ ok: false, error: "unauthorized" });
    }

    let { percent_to_journal } = req.body || {};
    const pct = Number(percent_to_journal);

    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return res
        .status(400)
        .json({ ok: false, error: "invalid_percent_to_journal" });
    }

    const result = await q(
      "UPDATE reviewer_market_bids SET percent_to_journal = ? WHERE reviewer_id = ?",
      [pct, reviewerId]
    );

    if (!result.affectedRows) {
      return res.status(404).json({
        ok: false,
        error: "no_market_bid_for_reviewer",
      });
    }

    // 🔁 NEW: find this bid’s segment and clear it
    const segRows = await q(
      `
      SELECT class_code, division_code
      FROM reviewer_market_bids
      WHERE reviewer_id = ?
      LIMIT 1
      `,
      [reviewerId]
    );

    if (segRows[0]) {
      await clearSegmentForCodes(
        dbp,
        segRows[0].class_code,
        segRows[0].division_code,
        { sendMail, BASE_URL }
      );
    }
await ensureReviewerSelfAuthorBlacklist(reviewerId);
const marketResult = await runAuthorReviewerMarketMaker(db, {
  sendMail,
  BASE_URL,
});

    return res.json({
      ok: true,
      market: marketResult,
      percent_to_journal: pct,
    });

  } catch (e) {
    console.error("PUT /reviewer/market/bid error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});  // <---- closes router.put()


// --- DELETE /api/reviewer/market/bid --------------------------------------
// Withdraw reviewer from market and clear the affected segment
router.delete("/reviewer/market/bid", requireReviewer, async (req, res) => {
  try {
    const reviewerId = req.reviewerId;
    if (!reviewerId) {
      return res.status(401).json({ ok: false, error: "unauthorized" });
    }

    // First, capture this bid's segment (if any) before deleting it
    const segRows = await q(
      `
      SELECT class_code, division_code
      FROM reviewer_market_bids
      WHERE reviewer_id = ?
      LIMIT 1
      `,
      [reviewerId]
    );

    if (!segRows.length) {
      // No active bid to delete
      return res.status(404).json({
        ok: false,
        message: "No active reviewer market bid found to delete",
      });
    }

    const seg = segRows[0];

    // Now delete the bid
    const result = await q(
      "DELETE FROM reviewer_market_bids WHERE reviewer_id = ?",
      [reviewerId]
    );

    if (!result.affectedRows) {
      return res.status(404).json({
        ok: false,
        message: "No active reviewer market bid found to delete",
      });
    }

    // 🔁 NEW: clear the affected segment after the change
    if (seg.class_code && seg.division_code) {
      await clearSegmentForCodes(dbp, seg.class_code, seg.division_code,{ sendMail, BASE_URL });
    }
await ensureReviewerSelfAuthorBlacklist(reviewerId);
const marketResult = await runAuthorReviewerMarketMaker(db, {
  sendMail,
  BASE_URL,
});

    return res.json({
      ok: true,
      market: marketResult,
      message: "You have been withdrawn from the reviewer market.",
    });
  } catch (e) {
    console.error("DELETE /reviewer/market/bid error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});


  // GET /api/reviewer/market/view
  // Returns blind market view from the reviewer's perspective:
  // - actorInMarket (does this reviewer have an active bid)
  // - actorBidPct
  // - highestBidPct (in this subject scope, including self)
  // - lowestAskPct (journal asks compatible with this reviewer, excluding blacklist)
  // - actorInTheMoney (is actorBidPct == highestBidPct)
  router.get("/reviewer/market/view", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;
      if (!reviewerId) {
        return res.status(401).json({ ok: false, error: "unauthorized" });
      }

      // 1) Load this reviewer's active bid from reviewer_market_bids
      const actorBids = await q(
        `SELECT
           reviewer_id,
           percent_to_journal,
           max_gas_price_gwei,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5
         FROM reviewer_market_bids
         WHERE reviewer_id = ?
         ORDER BY created_at DESC
         LIMIT 1`,
        [reviewerId]
      );

      const actorBid = actorBids[0] || null;
      const actorInMarket = !!actorBid;

      let subjectContext = null;
      if (actorBid) {
        subjectContext = {
          class_code: actorBid.class_code,
          division_code: actorBid.division_code,
          section_code1: actorBid.section_code1,
          section_code2: actorBid.section_code2,
          section_code3: actorBid.section_code3,
          section_code4: actorBid.section_code4,
          section_code5: actorBid.section_code5,
        };
      }
      // 🔴 NEW: if we know the subject segment, run the matcher for that segment
      if (subjectContext) {
        await clearSegmentForCodes(db, subjectContext.class_code, subjectContext.division_code, {
          sendMail,
          BASE_URL,
        });
      }
      // 🔴 END NEW
      // 2) All reviewer bids; filter by subject compatibility to compute global highest bid
      const allBids = await q(
        `SELECT
           reviewer_id,
           percent_to_journal,
           max_gas_price_gwei,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5
         FROM reviewer_market_bids`
      );

      let filteredBids = allBids;
      if (subjectContext) {
        filteredBids = allBids.filter((row) =>
          subjectsCompatible(subjectContext, row)
        );
      }

      let highestBidPct = null;
      for (const row of filteredBids) {
        const pct = row.percent_to_journal != null
          ? Number(row.percent_to_journal)
          : null;
        if (pct == null || !Number.isFinite(pct)) continue;
        if (highestBidPct === null || pct > highestBidPct) {
          highestBidPct = pct;
        }
      }

      // 3) Journal asks, excluding blacklist pairs for *this* reviewer
      const allAsks = await q(
        `SELECT
           a.journal_id,
           a.percent_to_journal,
           a.max_gas_price_gwei,
           a.class_code,
           a.division_code,
           a.section_code1,
           a.section_code2,
           a.section_code3,
           a.section_code4,
           a.section_code5
         FROM journal_market_asks a
         WHERE NOT EXISTS (
           SELECT 1
           FROM reviewer_journal_blacklist x
           WHERE x.reviewer_id = ?
             AND x.journal_id = a.journal_id
             AND x.released_at IS NULL         )`,
        [reviewerId]
      );

      let filteredAsks = allAsks;
      if (subjectContext) {
        filteredAsks = allAsks.filter((row) =>
          subjectsCompatible(subjectContext, row)
        );
      }

      let lowestAskPct = null;
      for (const row of filteredAsks) {
        const pct = row.percent_to_journal != null
          ? Number(row.percent_to_journal)
          : null;
        if (pct == null || !Number.isFinite(pct)) continue;
        if (lowestAskPct === null || pct < lowestAskPct) {
          lowestAskPct = pct;
        }
      }

      const actorBidPct = actorBid
        ? Number(actorBid.percent_to_journal)
        : null;

      const actorInTheMoney =
        actorInMarket &&
        highestBidPct !== null &&
        actorBidPct === highestBidPct;

      return res.json({
        ok: true,
        actorInMarket,
        actorBidPct,
        highestBidPct,
        lowestAskPct,
        actorInTheMoney,
      });
    } catch (e) {
      console.error("GET /reviewer/market/view error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

// This can go into your router (e.g., in `journalRoutes.js` or `reviewerRoutes.js`)

router.get("/market-status", async (req, res) => {
  try {
    const journalId = req.query.journalId;
    if (!journalId) {
      return res.status(400).json({ error: "Journal ID is required" });
    }

    // Get the lowest ask for the journal
    const lowestAsk = await q(
      `SELECT percent_to_journal, class_code, division_code, created_at 
       FROM journal_market_asks
       WHERE journal_id = ? 
       ORDER BY percent_to_journal ASC 
       LIMIT 1`,
      [journalId]
    );

    // Get the highest bid from reviewers for this journal
    const highestBid = await q(
      `SELECT percent_to_journal, class_code, division_code, created_at 
       FROM reviewer_market_bids 
       WHERE class_code = ? 
       ORDER BY percent_to_journal DESC 
       LIMIT 1`,
      [lowestAsk[0]?.class_code]  // assuming class_code matches for simplicity
    );

    return res.json({
      ok: true,
      lowestAsk: lowestAsk[0] || null,
      highestBid: highestBid[0] || null,
    });
  } catch (error) {
    console.error("Error fetching market status:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

// --- POST /api/reviewer/proposals/:id/accept ------------------------------------
router.post(
  "/reviewer/proposals/:id/accept",
  requireReviewer,
  async (req, res) => {
    try {
      const reviewerId = req.reviewerId;
      if (!reviewerId) {
        return res.status(401).json({ ok: false, error: "unauthorized" });
      }

      const proposalId = Number(req.params.id || 0);
      if (!Number.isFinite(proposalId) || proposalId <= 0) {
        return res.status(400).json({ ok: false, error: "invalid_proposal_id" });
      }

      const row = await loadProposalForReviewer(proposalId, reviewerId);
      if (!row) {
        return res.status(404).json({ ok: false, error: "proposal_not_found" });
      }

      const { status, status_reason } = row;

      // Safety: if already active or blacklisted, no further change.
      if (status === "active") {
        return res.json({
          ok: true,
          status,
          status_reason,
          message: "This contract is already active.",
        });
      }
      if (status === "blacklisted") {
        return res.json({
          ok: true,
          status,
          status_reason,
          message:
            "This proposal has already been rejected/blacklisted. Your acceptance cannot change it.",
        });
      }

            // Transitions
      if (status === "pending") {
        // First vote: Reviewer accepts
        await q(
          `
          UPDATE reviewer_journal_blacklist
          SET status = 'R_accepted'
          WHERE id = ?
          `,
          [proposalId]
        );

        // TODO: send email to journal: "Reviewer accepted, waiting on you."
        return res.json({
          ok: true,
          status: "R_accepted",
          status_reason,
          message: "You have accepted. Waiting for the journal to decide.",
        });
      }

      if (status === "J_accepted") {
        // Second vote: Journal already accepted, so this completes the trade
        await q(
          `
          UPDATE reviewer_journal_blacklist
          SET status = 'active', status_reason = ''
          WHERE id = ?
          `,
          [proposalId]
        );

        // ✅ NEW: once trade is active, journal is no longer "draft"
        await q(
          `
          UPDATE journals
          SET status='active', updated_at=NOW()
          WHERE id = ? AND status='draft'
          `,
          [row.journal_id]
        );

        // TODO: send email to both parties: "Contract is now active."
        return res.json({
          ok: true,
          status: "active",
          status_reason: "",
          message: "Both sides have accepted. The contract is now active.",
        });
      }

      if (status === "R_accepted") {
        // Already accepted by reviewer
        return res.json({
          ok: true,
          status,
          status_reason,
          message: "You have already accepted this proposal.",
        });
      }

      // Any other unexpected status: just echo
      return res.json({
        ok: true,
        status,
        status_reason,
        message: "No state change for this proposal.",
      });
    } catch (err) {
      console.error("POST /reviewer/proposals/:id/accept error:", err);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  }
);
// --- POST /api/reviewer/proposals/:id/reject ------------------------------------
router.post(
  "/reviewer/proposals/:id/reject",
  requireReviewer,
  async (req, res) => {
    try {
      const reviewerId = req.reviewerId;
      if (!reviewerId) {
        return res.status(401).json({ ok: false, error: "unauthorized" });
      }

      const proposalId = Number(req.params.id || 0);
      if (!Number.isFinite(proposalId) || proposalId <= 0) {
        return res.status(400).json({ ok: false, error: "invalid_proposal_id" });
      }

      const row = await loadProposalForReviewer(proposalId, reviewerId);
      if (!row) {
        return res.status(404).json({ ok: false, error: "proposal_not_found" });
      }

      const { status, status_reason } = row;

      // If already active, we don't let them "retro-reject"
      if (status === "active") {
        return res.json({
          ok: true,
          status,
          status_reason,
          message:
            "This contract is already active. Rejection is no longer possible.",
        });
      }

      if (status === "blacklisted") {
        return res.json({
          ok: true,
          status,
          status_reason,
          message: "This proposal is already blacklisted.",
        });
      }

      if (status === "pending") {
        // Simple: reviewer kills it first
        await q(
          `
          UPDATE reviewer_journal_blacklist
          SET status = 'blacklisted', status_reason = 'R_rejected'
          WHERE id = ?
          `,
          [proposalId]
        );
        // TODO: send email to journal: "Reviewer has rejected the proposal."
        return res.json({
          ok: true,
          status: "blacklisted",
          status_reason: "R_rejected",
          message: "You have rejected this proposal. The pair is now blacklisted.",
        });
      }

      if (status === "J_accepted") {
        // Journal already accepted; now reviewer rejects → both
        await q(
          `
          UPDATE reviewer_journal_blacklist
          SET status = 'blacklisted',
              status_reason = 'both'
          WHERE id = ?
          `,
          [proposalId]
        );
        // TODO: send email to both sides: "Proposal rejected after journal accepted."
        return res.json({
          ok: true,
          status: "blacklisted",
          status_reason: "both",
          message:
            "You have rejected this proposal after the journal accepted. The pair is now blacklisted.",
        });
      }

      if (status === "R_accepted") {
        // They accepted before; now attempt to reject.
        // Per our agreement: once accepted, we do not allow a “flip”.
        return res.json({
          ok: true,
          status,
          status_reason,
          message:
            "You have already accepted this proposal. It cannot be rejected now.",
        });
      }

      // Anything else: no change
      return res.json({
        ok: true,
        status,
        status_reason,
        message: "No state change for this proposal.",
      });
    } catch (err) {
      console.error("POST /reviewer/proposals/:id/reject error:", err);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  }
);

// --- The revuewer author market code starts here for routers

function reviewerAskMatchesAuthorBid(reviewerAsk, authorBid) {
  const norm = (v) => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s === "" ? null : s;
  };

  const classR = norm(reviewerAsk.class_code);
  const classA = norm(authorBid.class_code);
  if (!classR || !classA || classR !== classA) return false;

  const divR = norm(reviewerAsk.division_code);
  const divA = norm(authorBid.division_code);
  if (!divR || !divA || divR !== divA) return false;

  const authorSection = norm(authorBid.section_code);

  if (!authorSection) return true;

  const reviewerSections = [
    reviewerAsk.section_code1,
    reviewerAsk.section_code2,
    reviewerAsk.section_code3,
    reviewerAsk.section_code4,
    reviewerAsk.section_code5,
  ]
    .map(norm)
    .filter(Boolean);

  // No reviewer section list means reviewer covers all sections in division
  if (reviewerSections.length === 0) return true;

  return reviewerSections.includes(authorSection);
}


async function ensureReviewerSelfAuthorBlacklist(reviewerId) {
  const reviewers = await q(
    `SELECT id, wallet_address, orcid_id
     FROM reviewers
     WHERE id = ?
     LIMIT 1`,
    [reviewerId]
  );

  if (!reviewers.length) return;

  const reviewer = reviewers[0];

  const authors = await q(
    `SELECT id
     FROM authors
     WHERE
       orcid_id = ?
       OR LOWER(wallet) = LOWER(?)
     LIMIT 1`,
    [
      reviewer.orcid_id || "",
      reviewer.wallet_address || ""
    ]
  );

  if (!authors.length) return;

  const author = authors[0];

  const submissions = await q(
    `SELECT id
     FROM submissions
     WHERE author_id = ?
     LIMIT 1`,
    [author.id]
  );

  if (!submissions.length) return;

  const submission = submissions[0];

  const existing = await q(
    `SELECT id
     FROM author_reviewer_blacklist
     WHERE author_id = ?
       AND reviewer_id = ?
       AND submission_id = ?
     LIMIT 1`,
    [author.id, reviewer.id, submission.id]
  );

  if (existing.length) return;

  await q(
    `INSERT INTO author_reviewer_blacklist
       (
         author_id,
         reviewer_id,
         submission_id,
         agreed_eth,
         status,
         status_reason,
         is_permanent,
         created_by,
         created_at,
         last_status_at
       )
     VALUES
       (?, ?, ?, NULL, 'blacklisted', ?, 1, 'system', NOW(), NOW())`,
    [
      author.id,
      reviewer.id,
      submission.id,
      "self_identity_match"
    ]
  );
}

  // --- GET /api/reviewer/author-market/ask -------------------------------
  router.get("/reviewer/author-market/ask", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;
      const rows = await q(
        `SELECT
           reviewer_id,
           starting_ask_eth,
           max_gas_price_gwei,
           turnaround_days,
           max_revisions,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5,
           created_at,
           updated_at
         FROM reviewer_author_asks
         WHERE reviewer_id = ?
         LIMIT 1`,
        [reviewerId]
      );

      if (!rows.length) {
        return res.json({ ok: true, inMarket: false, ask: null });
      }

      return res.json({
        ok: true,
        inMarket: true,
        ask: rows[0],
      });
    } catch (e) {
      console.error("GET /reviewer/author-market/ask error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // --- POST /api/reviewer/author-market/ask ------------------------------
  // Publish latest reviewer_terms into reviewer_author_asks
  router.post("/reviewer/author-market/ask", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;

      // Reviewer cannot enter author market while engaged/pending elsewhere
      const engagedRows = await q(
        `SELECT id, author_id, submission_id, status
         FROM author_reviewer_blacklist
         WHERE reviewer_id = ?
           AND status IN ('pending', 'A_accepted', 'R_accepted', 'active')
         LIMIT 1`,
        [reviewerId]
      );

      if (engagedRows.length) {
        return res.status(409).json({
          ok: false,
          error: "reviewer_engaged",
          message:
            "You are currently engaged with an author-reviewer commitment and cannot enter the author market until it is completed.",
          engagement: engagedRows[0],
        });
      }

      const termsRows = await q(
        `SELECT
           starting_ask_eth,
           max_gas_price_gwei,
           turnaround_days,
           max_revisions,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5
         FROM reviewer_terms
         WHERE reviewer_id = ?
         ORDER BY version DESC, id DESC
         LIMIT 1`,
        [reviewerId]
      );

      if (!termsRows.length) {
        return res.status(400).json({
          ok: false,
          error: "no_terms_found",
          message: "This reviewer has no terms defined yet.",
        });
      }

      const t = termsRows[0];

      // One active ask per reviewer: replace existing
      await q(`DELETE FROM reviewer_author_asks WHERE reviewer_id = ?`, [reviewerId]);

      await q(
        `INSERT INTO reviewer_author_asks (
           reviewer_id,
           starting_ask_eth,
           max_gas_price_gwei,
           turnaround_days,
           max_revisions,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5,
           created_at,
           updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [
          reviewerId,
          t.starting_ask_eth,
          t.max_gas_price_gwei,
          t.turnaround_days,
          t.max_revisions,
          t.class_code,
          t.division_code,
          t.section_code1,
          t.section_code2,
          t.section_code3,
          t.section_code4,
          t.section_code5,
        ]
      );

      await ensureReviewerSelfAuthorBlacklist(reviewerId);

      const marketResult = await runAuthorReviewerMarketMaker(db, {
        sendMail,
        BASE_URL,
      });

      return res.json({ ok: true });
    } catch (e) {
      console.error("POST /reviewer/author-market/ask error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // --- PUT /api/reviewer/author-market/ask -------------------------------
  router.put("/reviewer/author-market/ask", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;
      const ask = Number(req.body?.starting_ask_eth);

      if (!Number.isFinite(ask) || ask <= 0) {
        return res.status(400).json({
          ok: false,
          error: "invalid_starting_ask_eth",
        });
      }

      const result = await q(
        `UPDATE reviewer_author_asks
         SET starting_ask_eth = ?, updated_at = NOW()
         WHERE reviewer_id = ?`,
        [ask, reviewerId]
      );

      if (!result.affectedRows) {
        return res.status(404).json({
          ok: false,
          error: "no_author_market_ask",
        });
      }

      await ensureReviewerSelfAuthorBlacklist(reviewerId);

      const marketResult = await runAuthorReviewerMarketMaker(db, {
        sendMail,
        BASE_URL,
      });

      return res.json({ ok: true, starting_ask_eth: ask });
    } catch (e) {
      console.error("PUT /reviewer/author-market/ask error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // --- DELETE /api/reviewer/author-market/ask ----------------------------
  router.delete("/reviewer/author-market/ask", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;

      const result = await q(
        `DELETE FROM reviewer_author_asks WHERE reviewer_id = ?`,
        [reviewerId]
      );

      if (!result.affectedRows) {
        return res.status(404).json({
          ok: false,
          error: "no_author_market_ask",
          message: "No active reviewer author-market ask found to delete.",
        });
      }

      const marketResult = await runAuthorReviewerMarketMaker(db, {
        sendMail,
        BASE_URL,
      });

      return res.json({
        ok: true,
        message: "You have been withdrawn from the author market.",
      });
    } catch (e) {
      console.error("DELETE /reviewer/author-market/ask error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // --- GET /api/reviewer/author-market/view ------------------------------
  router.get("/reviewer/author-market/view", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;

      // Current ask (if any)
      const askRows = await q(
        `SELECT
           reviewer_id,
           starting_ask_eth,
           max_gas_price_gwei,
           turnaround_days,
           max_revisions,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5,
           created_at
         FROM reviewer_author_asks
         WHERE reviewer_id = ?
         LIMIT 1`,
        [reviewerId]
      );

      const actorAsk = askRows[0] || null;
      const actorInMarket = !!actorAsk;

      // If not in market yet, use latest reviewer terms as subject context
      let subjectContext = actorAsk;
      if (!subjectContext) {
        const termRows = await q(
          `SELECT
             class_code,
             division_code,
             section_code1,
             section_code2,
             section_code3,
             section_code4,
             section_code5
           FROM reviewer_terms
           WHERE reviewer_id = ?
           ORDER BY version DESC, id DESC
           LIMIT 1`,
          [reviewerId]
        );
        subjectContext = termRows[0] || null;
      }

      // All author bids
      const bidRows = await q(
       `SELECT
         arb.id,
         arb.author_id,
         arb.submission_id,
         arb.bid_eth,
         arb.max_gas_price_gwei,
         arb.class_code,
         arb.division_code,
         arb.section_code,
         arb.created_at,
         ajs.journal_id1,
         ajs.journal_id2,
         ajs.journal_id3
       FROM author_reviewer_bids arb
       JOIN author_journal_selections ajs
         ON ajs.author_id = arb.author_id
         AND ajs.submission_id = arb.submission_id
       LEFT JOIN author_reviewer_blacklist arbl
         ON arbl.author_id = arb.author_id
         AND arbl.reviewer_id = ?
       WHERE arbl.id IS NULL
         AND EXISTS (
           SELECT 1
           FROM reviewer_journal_contracts rjc
           WHERE rjc.reviewer_id = ?
             AND rjc.contract_status = 'active'
             AND rjc.journal_id IN (
               ajs.journal_id1,
               ajs.journal_id2,
               ajs.journal_id3
             )
          )`,
        [reviewerId, reviewerId]
      );

      let compatibleBids = bidRows;
      if (subjectContext) {
        compatibleBids = bidRows.filter((row) =>
          reviewerAskMatchesAuthorBid(subjectContext, row)
        );
      }

      let highestBidEth = null;

let lowestAskEth = null;

const allAskRows = await q(
  `SELECT starting_ask_eth
   FROM reviewer_author_asks`
);

for (const row of allAskRows) {
  const ask = row.starting_ask_eth != null
    ? Number(row.starting_ask_eth)
    : null;

  if (ask == null || !Number.isFinite(ask)) continue;

  if (lowestAskEth === null || ask < lowestAskEth) {
    lowestAskEth = ask;
  }
}

    for (const row of compatibleBids) {
        const bid = row.bid_eth != null ? Number(row.bid_eth) : null;
        if (bid == null || !Number.isFinite(bid)) continue;
        if (highestBidEth === null || bid > highestBidEth) {
          highestBidEth = bid;
        }
      }

      const actorAskEth =
        actorAsk && actorAsk.starting_ask_eth != null
          ? Number(actorAsk.starting_ask_eth)
          : null;

      const actorInTheMoney =
        actorInMarket &&
        actorAskEth !== null &&
        lowestAskEth !== null &&
        actorAskEth === lowestAskEth;

      return res.json({
        ok: true,
        actorInMarket,
        actorAskEth,
        highestBidEth,
        lowestAskEth,
        actorInTheMoney,
      });
    } catch (e) {
      console.error("GET /reviewer/author-market/view error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });


  // GET /api/reviewer/journal-contracts
  // List contracts only when the reviewer has no active author contract.
  router.get("/reviewer/journal-contracts", requireReviewer, async (req, res) => {
    try {
      const reviewerId = req.reviewerId;

      // An outstanding author review blocks journal-contract management.
      const outstanding = await q(
        `SELECT id
         FROM author_reviewer_contracts
         WHERE reviewer_id = ?
           AND contract_status = 'active'
         LIMIT 1`,
        [reviewerId]
      );

      if (outstanding.length) {
        return res.status(409).json({
          ok: false,
          error: "outstanding_author_contract",
          message:
            "You have an outstanding author review. Complete it before managing journal contracts.",
        });
      }

      const contracts = await q(
        `SELECT
           c.id AS contract_id,
           c.journal_id,
           j.name AS journal_name,
           j.slug AS journal_slug,
           c.agreed_percent,
           c.categories_json,
           c.started_at
         FROM reviewer_journal_contracts c
         JOIN journals j ON j.id = c.journal_id
         WHERE c.reviewer_id = ?
           AND c.contract_status = 'active'
         ORDER BY j.name ASC, c.id ASC`,
        [reviewerId]
      );

      return res.json({
        ok: true,
        contracts,
      });
    } catch (err) {
      console.error("[reviewer] journal-contracts GET error:", err);
      return res.status(500).json({
        ok: false,
        error: "server_error",
      });
    }
  });


  // POST /api/reviewer/journal-contracts/challenge
  router.post(
    "/reviewer/journal-contracts/challenge",
    requireReviewer,
    async (req, res) => {
      try {
        const reviewerId = req.reviewerId;

        // Look up the wallet registered to this reviewer.
        const rows = await q(
          `SELECT wallet_address
           FROM reviewers
           WHERE id = ? AND is_active = 1
           LIMIT 1`,
          [reviewerId]
        );

        if (!rows.length || !isEth(rows[0].wallet_address)) {
          return res.status(403).json({
            ok: false,
            error: "reviewer_not_active",
          });
        }

        const wallet = normAddr(rows[0].wallet_address);
        const nonce = crypto.randomBytes(32).toString("hex");
        const expiresAt = Date.now() + 5 * 60 * 1000;

        const message =
          `Alexandria Review — Journal Contract Management\n` +
          `Wallet: ${wallet}\n` +
          `Nonce: ${nonce}\n` +
          `Purpose: Verify wallet ownership for journal contract management`;

        // Invalidate any previous verification and challenge.
        req.session.journalContractsVerified = null;
        req.session.journalContractsChallenge = {
          reviewerId,
          wallet,
          message,
          expiresAt,
        };

        return res.json({
          ok: true,
          message,
          wallet,
          expiresAt,
        });
      } catch (err) {
        console.error("[reviewer] journal-contracts challenge error:", err);
        return res.status(500).json({
          ok: false,
          error: "server_error",
        });
      }
    }
  );


  // POST /api/reviewer/journal-contracts/verify
  router.post(
    "/reviewer/journal-contracts/verify",
    requireReviewer,
    async (req, res) => {
      try {
        const reviewerId = Number(req.reviewerId);
        const challenge = req.session?.journalContractsChallenge;
        const signature = req.body?.signature;

        if (
          !challenge ||
          Number(challenge.reviewerId) !== reviewerId ||
          Date.now() > challenge.expiresAt
        ) {
          return res.status(403).json({
            ok: false,
            error: "challenge_missing_or_expired",
          });
        }

        // Consume the challenge, even if signature verification fails.
        req.session.journalContractsChallenge = null;
        req.session.journalContractsVerified = null;

        if (typeof signature !== "string") {
          return res.status(400).json({
            ok: false,
            error: "missing_signature",
          });
        }

        const recoveredWallet = normAddr(
          verifyMessage(challenge.message, signature)
        );

        // Recheck the registered wallet rather than trusting session data.
        const rows = await q(
          `SELECT wallet_address
           FROM reviewers
           WHERE id = ? AND is_active = 1
           LIMIT 1`,
          [reviewerId]
        );

        if (
          !rows.length ||
          recoveredWallet !== normAddr(rows[0].wallet_address) ||
          recoveredWallet !== challenge.wallet
        ) {
          return res.status(403).json({
            ok: false,
            error: "wallet_verification_failed",
          });
        }

        req.session.journalContractsVerified = {
          reviewerId,
          wallet: recoveredWallet,
          expiresAt: Date.now() + 5 * 60 * 1000,
        };

        return res.json({
          ok: true,
          verified: true,
        });
      } catch (err) {
        console.error("[reviewer] wallet verification error:", err);
        return res.status(400).json({
          ok: false,
          error: "invalid_signature",
        });
      }
    }
  );

  // POST /api/reviewer/journal-contracts/terminate
  router.post(
    "/reviewer/journal-contracts/terminate",
    requireReviewer,
    async (req, res) => {
      const reviewerId = Number(req.reviewerId);
      const contractId = Number(req.body?.contractId);
      const verified = req.session?.journalContractsVerified;

      if (!Number.isSafeInteger(contractId) || contractId <= 0) {
        return res.status(400).json({
          ok: false,
          error: "invalid_contract_id",
        });
      }

      // Require recent proof of ownership of the registered wallet.
      if (
        !verified ||
        Number(verified.reviewerId) !== reviewerId ||
        Date.now() > verified.expiresAt
      ) {
        return res.status(403).json({
          ok: false,
          error: "wallet_verification_required",
        });
      }

      let conn;

      try {
        conn = await dbp.getConnection();
        await conn.beginTransaction();

        // Lock the reviewer to serialize contract-management changes.
        const [reviewers] = await conn.query(
          `SELECT wallet_address
           FROM reviewers
           WHERE id = ? AND is_active = 1
           FOR UPDATE`,
          [reviewerId]
        );

        if (
          reviewers.length !== 1 ||
          !isEth(reviewers[0].wallet_address) ||
          normAddr(reviewers[0].wallet_address) !== verified.wallet
        ) {
          await conn.rollback();
          return res.status(403).json({
            ok: false,
            error: "wallet_verification_failed",
          });
        }

        // An outstanding author review prohibits termination.
        const [outstanding] = await conn.query(
          `SELECT id
           FROM author_reviewer_contracts
           WHERE reviewer_id = ?
             AND contract_status = 'active'
           LIMIT 1
           FOR UPDATE`,
          [reviewerId]
        );

        if (outstanding.length) {
          await conn.rollback();
          return res.status(409).json({
            ok: false,
            error: "outstanding_author_contract",
            message:
              "You have an outstanding author review. Complete it before managing journal contracts.",
          });
        }

        // Lock only the selected active journal contract.
        const [contracts] = await conn.query(
          `SELECT id, journal_id, created_from_blacklist_id
           FROM reviewer_journal_contracts
           WHERE id = ?
             AND reviewer_id = ?
             AND contract_status = 'active'
           FOR UPDATE`,
          [contractId, reviewerId]
        );

        if (contracts.length !== 1) {
          await conn.rollback();
          return res.status(404).json({
            ok: false,
            error: "active_contract_not_found",
          });
        }

        const contract = contracts[0];

        if (!contract.created_from_blacklist_id) {
          await conn.rollback();
          return res.status(409).json({
            ok: false,
            error: "missing_blacklist_reference",
          });
        }

        // Release the original relationship without deleting its history.
        const [release] = await conn.query(
          `UPDATE reviewer_journal_blacklist
           SET released_at = NOW(),
               status_reason = 'journal_contract_terminated',
               reviewer_accept_token = NULL,
               reviewer_reject_token = NULL,
               journal_accept_token = NULL,
               journal_reject_token = NULL
           WHERE id = ?
             AND reviewer_id = ?
             AND journal_id = ?
             AND released_at IS NULL`,
          [
            contract.created_from_blacklist_id,
            reviewerId,
            contract.journal_id,
          ]
        );

        if (release.affectedRows !== 1) {
          await conn.rollback();
          return res.status(409).json({
            ok: false,
            error: "blacklist_release_failed",
          });
        }

        const [termination] = await conn.query(
          `UPDATE reviewer_journal_contracts
           SET contract_status = 'terminated',
               ended_at = NOW()
           WHERE id = ?
             AND reviewer_id = ?
             AND contract_status = 'active'`,
          [contractId, reviewerId]
        );

        if (termination.affectedRows !== 1) {
          await conn.rollback();
          return res.status(409).json({
            ok: false,
            error: "contract_termination_failed",
          });
        }

        await conn.commit();

        // Require a new wallet verification for another termination.
        req.session.journalContractsVerified = null;

        return res.json({
          ok: true,
          terminated: true,
          contractId,
        });
      } catch (err) {
        if (conn) {
          try {
            await conn.rollback();
          } catch (rollbackError) {
            console.error("[reviewer] rollback error:", rollbackError);
          }
        }

        console.error("[reviewer] journal termination error:", err);

        return res.status(500).json({
          ok: false,
          error: "server_error",
        });
      } finally {
        if (conn) conn.release();
      }
    }
  );

  return router;
}
