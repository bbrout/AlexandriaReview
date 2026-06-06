// backend/server.js (ESM)
// ----------------------
// Fully updated to use Library of Congress JSON‑LD endpoints (id.loc.gov)
// and preserve your existing routes (journals, reviewer, library-auth, etc.).
// No top-level await. No cheerio scraping. CORS/session config unchanged.

// ===== imports =====
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import cors from 'cors';
import mysql from 'mysql2';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import crypto from 'crypto';
import fetch from 'node-fetch';

// routers
import authorRoutes from "./routes/authorRoutes.js";
import libraryAuthRouter from './routes/libraryAuth.js';
import libraryAdminRouter from './routes/libraryAdmin.js';
import journalsRouter from './routes/journals.js';
import reviewerRouter from './routes/reviewerRoutes.js';
import deweyRouter from "./routes/deweyRoutes.js";
import reviewerJournalMarketRoutes from "./routes/reviewerJournalMarketRoutes.js";
import proposalsRouter from "./routes/proposalsRoutes.js";
import authorMarketRouter from "./routes/authorMarketRoutes.js";
import authorSubmissionsRouter from "./routes/authorSubmissionsRoutes.js";
import authorEscrowRoutes from "./routes/authorEscrowRoutes.js";
import authorTermsRoutes from "./routes/authorTermsRoutes.js";
import reviewerReviewRoutes from "./routes/reviewerReviewRoutes.js";


// ...

console.log("[SERVER] Starting Alexandria API server");

// ===== process error guards =====
process.on('unhandledRejection', (e) => { console.error('[UNHANDLED REJECTION]', e); });
process.on('uncaughtException', (e) => { console.error('[UNCAUGHT EXCEPTION]', e); });

// ===== __dirname (ESM) =====
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

// ===== env =====
dotenv.config({ path: path.join(__dirname, '../.env') });

// ===== flags/log =====
const DEBUG = process.env.DEBUG_API === '1';
const log = (...args) => { if (DEBUG) console.log('[DEBUG]', ...args); };

// ===== app & CORS =====
const app = express();
app.set("trust proxy", 1);

// --- CORS setup (simplified, robust) ---
const corsOptions = {
  origin(origin, callback) {
    // Allow no-origin (curl, Postman, internal calls)
    if (!origin) return callback(null, true);

    // Explicitly allow your frontend origins
    const allowed = [
      "https://www.alexandriareview.org",
      "https://alexandriareview.org",
      "http://localhost:5173",
      "http://localhost:3000",
    ];

    if (allowed.includes(origin)) {
      return callback(null, true);
    }

    console.warn("[CORS] blocked Origin:", origin);
    return callback(new Error("Not allowed by CORS"));
  },
  credentials: true,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "Accept",
  ],
};

app.use(cors(corsOptions));

// single debug logger (no duplicates)
app.use((req, _res, next) => {
  if (process.env.DEBUG_API === "1") {
    if (req.method === "OPTIONS") {
      console.log(
        "[PREFLIGHT]",
        req.method,
        req.url,
        "Origin=",
        req.headers.origin,
        "ACR-Method=",
        req.headers["access-control-request-method"],
        "ACR-Headers=",
        req.headers["access-control-request-headers"]
      );
    } else {
      console.log(
        "[REQ]",
        req.method,
        req.url,
        "Origin=",
        req.headers.origin || ""
      );
    }
  }
  next();
});

// parsers
// single debug logger (no duplicates)
app.use((req, _res, next) => {
  if (process.env.DEBUG_API === "1") {
    if (req.method === "OPTIONS") {
      console.log(
        "[PREFLIGHT]",
        req.method,
        req.url,
        "Origin=",
        req.headers.origin,
        "ACR-Method=",
        req.headers["access-control-request-method"],
        "ACR-Headers=",
        req.headers["access-control-request-headers"]
      );
    } else {
      console.log(
        "[REQ]",
        req.method,
        req.url,
        "Origin=",
        req.headers.origin || ""
      );
    }
  }
  next();
});

// parsers (skip multipart/form-data so uploads don't get parsed as JSON)
app.use((req, res, next) => {
  const ct = req.headers["content-type"] || "";
  if (ct.startsWith("multipart/form-data")) return next();
  return express.json({ limit: "50mb" })(req, res, next);
});

app.use((req, res, next) => {
  const ct = req.headers["content-type"] || "";
  if (ct.startsWith("multipart/form-data")) return next();
  return express.urlencoded({ extended: true, limit: "50mb" })(req, res, next);
});

if (DEBUG) app.use((req, _res, next) => { console.log('[REQ]', req.method, req.url); next(); });

// ===== db pool (MySQL) =====
const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

db.getConnection((err, conn) => {
  if (err) {
    console.error('❌ MySQL connect failed:', err.code, err.message);
  } else {
    console.log('✅ Connected to DE MySQL (pool ready)');
    conn.release();
  }
});

// ===== mailer =====
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: Number(process.env.SMTP_PORT) === 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});
transporter.verify((err) => {
  if (err) console.error('[MAIL:verify:error]', err.message);
  else console.log('[MAIL:verify] SMTP ready');
});
const sendMail = async (to, subject, text) => {
  try {
    const info = await transporter.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text });
    console.log('[MAIL:sent]', info.messageId);
  } catch (err) {
    console.error('[MAIL:error]', err.message);
  }
};

// ===== sessions =====
const BASE_URL = process.env.BASE_URL || 'https://alexandriareview.org';
app.use(session({
  name: 'ARSESS',
  secret: process.env.SESSION_SECRET || 'dev-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: true,             // SameSite=None requires secure
    sameSite: 'none',         // cross-site (www <-> ar-api)
    domain: '.alexandriareview.org',
    maxAge: 30 * 60 * 1000,
  },
}));

// debug session endpoint
app.get('/api/debug/session', (req, res) => {
  const info = {
    sessionID: req.sessionID || null,
    hasSession: !!req.session,
    accountId: req.session?.accountId ?? null,
    libraryId: req.session?.libraryId ?? null,
    reviewerId: req.session?.reviewerId ?? null,   // <--- add this
    origin: req.get('Origin') || null,
    cookiePresent: !!req.headers.cookie,
  };
  if (process.env.DEBUG_API === '1') {
    console.log('[DEBUG:/api/debug/session]', info);
  }
  res.json(info);
});

// ===== Escrow Routes

app.use(authorEscrowRoutes(db));
app.use(authorTermsRoutes(db));
// ===== routers (mount after db & sessions) =====
const deps = { sendMail, BASE_URL };

app.use(authorRoutes(db));
app.use('/api/journals', journalsRouter(db, { sendMail, BASE_URL }));
app.use('/api/libraries', libraryAdminRouter(db));
app.use('/api/library-auth', libraryAuthRouter(db, deps));
app.use('/api', libraryAdminRouter(db));   // required by your previous code
app.use('/api', reviewerRouter(db, deps));
app.use("/api/dewey", deweyRouter(db));
app.use("/api/market", reviewerJournalMarketRoutes(db, { sendMail, BASE_URL }));
app.use("/api/proposals", proposalsRouter(db, { sendMail, BASE_URL }));
app.use("/api/author", authorMarketRouter(db, { sendMail, BASE_URL }));
app.use("/api/author/submissions", authorSubmissionsRouter(db, { sendMail }));
app.use("/api", reviewerReviewRoutes(db, deps));

app.get("/api/__whoami", (req, res) => {
  res.json({
    ok: true,
    message: "Hello from THIS backend",
    pid: process.pid,
  });
});


// ===== health =====
app.get('/api/health/db', (req, res) => {
  if (DEBUG) console.log('[DEBUG] /api/health/db hit');
  db.query('SELECT DATABASE() AS db, NOW() AS now', (err, rows) => {
    if (err) return res.status(500).json({ db_connected: false, error: err.code || 'DB error' });
    if (DEBUG) console.log('[DEBUG] DB ping ok:', rows[0]);
    res.json({ db_connected: true, info: rows[0] });
  });
});

app.get('/api/health/authors', (req, res) => {
  if (DEBUG) console.log('[DEBUG] /api/health/authors hit');
  db.query("SHOW TABLES LIKE 'authors'", (err, tables) => {
    if (err) return res.status(500).json({ ok: false, error: err.code });
    const exists = tables && tables.length > 0;
    if (!exists) return res.json({ exists: false });
    db.query('SELECT COUNT(*) AS cnt FROM authors', (err2, rows) => {
      if (err2) return res.status(500).json({ ok: false, error: err2.code });
      if (DEBUG) console.log('[DEBUG] authors count:', rows[0].cnt);
      res.json({ exists: true, count: rows[0].cnt });
    });
  });
});

// ===== ORCID exchange =====
app.post('/api/orcid/exchange', async (req, res) => {
  try {
    const { code, wallet: walletBody, state } = req.body || {};
    let wallet = walletBody;
    if (!wallet && state && typeof state === 'string' && state.includes(':')) {
      const parts = state.split(':');
      wallet = parts[1] || walletBody;
    }

    const dbg = {
      received_code: !!code,
      received_wallet: !!wallet,
      token_status: null,
      orcid_id: null,
      db_insert_attempted: false,
      db_affected_rows: 0,
      created: false,
    };

    if (!code || !wallet) return res.status(400).json({ error: 'missing code or wallet', debug: dbg });

    const redirectUri = process.env.ORCID_REDIRECT_URI;
    dbg.redirect_uri = redirectUri;
    if (process.env.BACKEND_DEBUG === '1') console.log(`[DEBUG] ORCID exchange using redirect_uri="${redirectUri}"`);

    const tokenResp = await fetch('https://orcid.org/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.ORCID_CLIENT_ID,
        client_secret: process.env.ORCID_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }),
    });

    dbg.token_status = tokenResp.status;
    const token = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok) return res.status(400).json({ error: token?.error || 'exchange failed', debug: dbg });

    console.log("[ORCID TOKEN DEBUG]", token);

    const orcidId = token?.orcid;
    let authorEmail = null;

    try {
      const emailResp = await fetch(`https://pub.orcid.org/v3.0/${orcidId}/email`, {
        headers: {
          Authorization: `Bearer ${token.access_token}`,
          Accept: "application/json",
        },
      });

      const emailJson = await emailResp.json().catch(() => ({}));

      const emails = emailJson?.email || [];
      const primary = emails.find((e) => e.primary === true) || emails[0];

      authorEmail = primary?.email || null;

      dbg.author_email_status = emailResp.status;
      dbg.author_email = authorEmail;
    } catch (e) {
      dbg.author_email_error = String(e);
    }

    if (!orcidId) return res.status(500).json({ error: 'no orcid in token', debug: dbg });

    authorEmail =
      token?.email ||
      token?.author_email ||
      token?.emails?.[0]?.email ||
      null;

    const lowerWallet = String(wallet).toLowerCase();
    dbg.db_insert_attempted = true;

    db.query(
      `INSERT INTO authors (wallet, orcid_id, author_email, date_registered)
       VALUES (?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         orcid_id = VALUES(orcid_id),
         author_email = VALUES(author_email)`,
      [lowerWallet, orcidId, authorEmail],
        (err, result) => {
          if (err) return res.status(500).json({ error: 'DB error', debug: dbg });
          dbg.db_affected_rows = result?.affectedRows || 0;
          dbg.created = result?.affectedRows === 1;
          dbg.author_email = authorEmail || null;
          if (process.env.BACKEND_DEBUG === '1') {
            console.log('[DEBUG] ORCID linked OK:', {
              wallet: lowerWallet,
              orcidId,
              affectedRows: result?.affectedRows || 0,
            });
          }
          return res.json({
            ok: true,
            created: dbg.created,
            orcid_id: orcidId,
            debug: dbg,
          });
        }
      );

  } catch (e) {
    console.error('Server error in /api/orcid/exchange:', e);
    return res.status(500).json({ error: 'server error' });
  }
});

// ----- Author API -----

app.post("/api/author/email/request-verification", (req, res) => {
  const wallet = String(req.body.wallet || "").trim().toLowerCase();
  const authorEmail = String(req.body.author_email || "").trim().toLowerCase();

  if (!wallet || !authorEmail) {
    return res.status(400).json({ ok: false, error: "wallet_and_email_required" });
  }

  const token = crypto.randomBytes(32).toString("hex");

  db.query(
    `UPDATE authors
     SET author_email = ?,
         email_verify_token = ?,
         email_verified = 0,
         email_verified_at = NULL
     WHERE LOWER(wallet) = ?`,
    [authorEmail, token, wallet],
    async (err, result) => {
      if (err) return res.status(500).json({ ok: false, error: "db_error" });
      if (!result.affectedRows) return res.status(404).json({ ok: false, error: "author_not_found" });

const API_BASE_URL =
  process.env.API_BASE_URL || "https://ar-api.alexandriareview.org";

const verifyUrl = `${API_BASE_URL}/api/author/email/verify?token=${token}`;

      await sendMail(
        authorEmail,
        "Alexandria Review – Verify your author email",
        `Please verify your author email:\n\n${verifyUrl}\n\nSincerely,\nAlexandria Review`
      );

      return res.json({ ok: true });
    }
  );
});

app.get("/api/author/email/verify", (req, res) => {
  const token = String(req.query.token || "").trim();

  if (!token) return res.status(400).send("Missing token.");

  db.query(
    `UPDATE authors
     SET email_verified = 1,
         email_verified_at = NOW(),
         email_verify_token = NULL
     WHERE email_verify_token = ?`,
    [token],
    (err, result) => {
      if (err) return res.status(500).send("Database error.");
      if (!result.affectedRows) return res.status(400).send("Invalid or expired token.");
      return res.send("Author email verified. You may close this window.");
    }
  );
});



app.get('/api/author/status', (req, res) => {
  const wallet = String(req.query.wallet || '').trim().toLowerCase();
  if (!wallet) return res.status(400).json({ error: 'wallet_required' });
  db.query('SELECT wallet, orcid_id FROM authors WHERE wallet=?', [wallet], (err, rows) => {
    if (err) return res.status(500).json({ error: 'db_error' });
    if (!rows || !rows.length) return res.json({ exists: false });
    const a = rows[0];
    return res.json({ exists: true, wallet: a.wallet, orcidId: a.orcid_id || null });
  });
});

app.get('/api/check-author/:wallet', (req, res) => {
  const wallet = String(req.params.wallet || '').trim();
  res.setHeader('Cache-Control', 'no-store');

  console.log("[CHECK-AUTHOR] incoming wallet:", wallet);

  db.query(
    `SELECT id, wallet, orcid_id, author_email, email_verified
     FROM authors
     WHERE wallet = ?
     LIMIT 1`,
    [wallet],
    (err, rows) => {
      if (err) {
        console.error("[CHECK-AUTHOR] db error:", err);
        return res.status(500).json({ ok: false, error: 'db_error' });
      }

      if (!rows || rows.length === 0) {
        return res.status(404).json({
          ok: false,
          exists: false,
          found: false,
        });
      }

      const a = rows[0];

      return res.json({
        ok: true,
        exists: true,
        found: true,
        id: a.id,
        author_id: a.id,
        wallet: a.wallet,
        orcid_id: a.orcid_id,
        orcidId: a.orcid_id,
        author_email: a.author_email || "",
        authorEmail: a.author_email || "",
        email_verified: !!a.email_verified,
        emailVerified: !!a.email_verified,
      });
if (DEBUG) {
  console.log("[DEBUG] rows returned:", rows?.length || 0);
  console.log("[DEBUG] rows:", rows);
}
    }
  );
});

app.post('/api/author/email/request-verification', (req, res) => {
  const wallet = String(req.body?.wallet || '').trim().toLowerCase();
  const authorEmail = String(req.body?.author_email || '').trim().toLowerCase();

  if (!wallet || !authorEmail) {
    return res.status(400).json({ ok: false, error: 'wallet_and_email_required' });
  }

  const token = crypto.randomBytes(32).toString('hex');

  db.query(
    `UPDATE authors
     SET author_email = ?,
         email_verify_token = ?,
         email_verified = 0,
         email_verified_at = NULL
     WHERE LOWER(wallet) = ?`,
    [authorEmail, token, wallet],
    async (err, result) => {
      if (err) return res.status(500).json({ ok: false, error: 'db_error' });
      if (!result.affectedRows) {
        return res.status(404).json({ ok: false, error: 'author_not_found' });
      }

      const verifyUrl = `${BASE_URL}/api/author/email/verify?token=${token}`;

      await sendMail(
        authorEmail,
        'Alexandria Review – Verify your author email',
        [
          'Please verify your author email for Alexandria Review.',
          '',
          verifyUrl,
          '',
          'Sincerely,',
          'Alexandria Review',
        ].join('\n')
      );

      return res.json({ ok: true });
    }
  );
});

app.get('/api/author/email/verify', (req, res) => {
  const token = String(req.query.token || '').trim();

  if (!token) return res.status(400).send('Missing token.');

  db.query(
    `UPDATE authors
     SET email_verified = 1,
         email_verified_at = NOW(),
         email_verify_token = NULL
     WHERE email_verify_token = ?`,
    [token],
    (err, result) => {
      if (err) return res.status(500).send('Database error.');
      if (!result.affectedRows) {
        return res.status(400).send('Invalid or expired verification token.');
      }

      return res.send('Author email verified. You may close this window.');
    }
  );
});


app.post('/api/author/register', (req, res) => {
  const wallet = String(req.body?.wallet || '').trim().toLowerCase();
  const orcidId = String(req.body?.orcidId || '').trim() || null;
  const displayName = req.body?.displayName || null; // kept for compatibility
  if (!wallet || !orcidId) return res.status(400).json({ error: 'wallet_and_orcid_required' });
  if (DEBUG) console.log('[DEBUG] /api/author/register', { wallet, orcidId, displayName });
  db.query(
    `INSERT INTO authors (wallet, orcid_id)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE orcid_id = VALUES(orcid_id)`,
    [wallet, orcidId],
    (err, result) => {
      if (err) return res.status(500).json({ error: 'db_error' });
      if (DEBUG) console.log('[DEBUG] author/register upsert ok affectedRows=', result?.affectedRows);
      return res.json({ ok: true });
    }
  );
});

app.get('/api/author/orcid/login', (req, res) => {
  const wallet = String(req.query.wallet || '').trim().toLowerCase();
  if (!wallet) return res.status(400).json({ error: 'wallet_required' });
  const nonce = crypto.randomBytes(16).toString('hex');
  const state = `${nonce}:${wallet}`;
  const base = process.env.ORCID_BASE || 'https://orcid.org';
  const url = new URL(`${base}/oauth/authorize`);
    url.searchParams.set('client_id', process.env.ORCID_CLIENT_ID);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', '/authenticate');
    url.searchParams.set('redirect_uri', process.env.ORCID_REDIRECT_URI);
    url.searchParams.set('state', state);
    url.searchParams.set('prompt', 'login');
    console.log("[AUTHOR ORCID LOGIN URL]", url.toString());

      return res.json({ url: url.toString(), state });
});

app.post('/api/author/orcid/exchange', (req, res, next) => { req.url = '/api/orcid/exchange'; next(); });

// ===== Library of Congress via JSON‑LD (id.loc.gov) =====

const SKOS_PREF     = "http://www.w3.org/2004/02/skos/core#prefLabel";
const SKOS_NAR      = "http://www.w3.org/2004/02/skos/core#narrower";
const SKOS_HAS_TOP  = "http://www.w3.org/2004/02/skos/core#hasTopConcept";
const MADS_LABEL    = "http://www.loc.gov/mads/rdf/v1#authoritativeLabel";

// JSON-LD keys/constants (put with your other consts)
const RDFS_LABEL   = "http://www.w3.org/2000/01/rdf-schema#label";
const MADS_SCHEME  = "http://www.loc.gov/mads/rdf/v1#MADSScheme";
const MADS_COLL    = "http://www.loc.gov/mads/rdf/v1#MADSCollection";
const MADS_HAS_TOP = "http://www.loc.gov/mads/rdf/v1#hasTopMember";

// LoC uses http:// in @id; normalize lookups so http/https both work
const normId = (s="") => String(s).replace(/^https:\/\//, "http://");

function asArray(v){ return Array.isArray(v) ? v : (v ? [v] : []); }

function toGraph(json){
  // LoC often returns an array of nodes (no @graph). Normalize to array of nodes.
  if (Array.isArray(json)) return json;
  if (json && Array.isArray(json["@graph"])) return json["@graph"];
  return json ? [json] : [];
}

function byId(nodes, id){
  return nodes.find(n => n?.["@id"] === id) || null;
}

function englishLabelFrom(node){
  // 1) prefer skos:prefLabel en
  const prefs = asArray(node?.[SKOS_PREF]);
  const en = prefs.find(x => (x?.["@language"] || "").toLowerCase().startsWith("en"));
  if (en?.["@value"]) return en["@value"];
  if (prefs[0]?.["@value"]) return prefs[0]["@value"];
  // 2) then rdfs:label en
  const rdfs = asArray(node?.[RDFS_LABEL]);
  const rdfsEn = rdfs.find(x => (x?.["@language"] || "").toLowerCase().startsWith("en"));
  if (rdfsEn?.["@value"]) return rdfsEn["@value"];
  if (rdfs[0]?.["@value"]) return rdfs[0]["@value"];
  // 3) then mads:authoritativeLabel
  const mads = asArray(node?.[MADS_LABEL]);
  if (mads[0]?.["@value"]) return mads[0]["@value"];
  return "";
}

async function fetchJsonLD(url) {
  const u = url.endsWith(".json") ? url : `${url}.json`;
  const res = await fetch(u, {
    headers: {
      "User-Agent": "AlexandriaReview/1.0",
      "Accept": "application/ld+json, application/json"
    }
  });
  if (!res.ok) throw new Error(`Upstream ${res.status} for ${u}`);
  return res.json();
}




const graph = (json) => {
  if (Array.isArray(json)) return json.flatMap(x => Array.isArray(x["@graph"]) ? x["@graph"] : []);
  return Array.isArray(json?.["@graph"]) ? json["@graph"] : [];
};

// Base IDs as LoC actually publishes them:
const LCC_SCHEME_ID = "http://id.loc.gov/authorities/classification";
const classId = (letter) => `http://id.loc.gov/authorities/classification/${letter}`;

// GET /api/loc/classes → [{ code:"A", title:"General Works" }, ...]
app.get("/api/loc/classes", async (req, res) => {
  try {
    const scheme = "http://id.loc.gov/authorities/classification";
    const json = await fetchJsonLD(scheme);
    const nodes = toGraph(json);

    // Find scheme node (exact id or by type)
    const schemeNode =
      byId(nodes, scheme) ||
      nodes.find(n => asArray(n?.["@type"]).includes(MADS_SCHEME));

    if (!schemeNode) {
      return res.json({ ok: true, classes: [] });
    }

    // Top concepts may be under SKOS or MADS
    const topUris = [
      ...asArray(schemeNode[SKOS_HAS_TOP]).map(x => x?.["@id"]).filter(Boolean),
      ...asArray(schemeNode[MADS_HAS_TOP]).map(x => x?.["@id"]).filter(Boolean),
    ];

    // Fallback: if nothing linked, infer nodes whose id ends with /classification/[A-Z]
    const inferred = !topUris.length
      ? nodes.map(n => n?.["@id"])
              .filter(id => typeof id === "string" && /\/classification\/[A-Z]$/.test(id))
      : [];

    const uris = topUris.length ? topUris : inferred;

    const out = [];
    for (const uri of uris) {
      try {
        const j = await fetchJsonLD(uri);
        const g = toGraph(j);
        const node = byId(g, uri) || g[0] || {};
        const code = (uri.split("/").pop() || "").toUpperCase();
        const title = englishLabelFrom(node) || code;
        if (code) out.push({ code, title });
      } catch {
        // skip broken
      }
    }
    out.sort((a,b) => a.code.localeCompare(b.code));
    res.json({ ok: true, classes: out });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

// GET /api/loc/subclasses/:cls → [{ code:"QA", title:"Mathematics" }, ...]
app.get("/api/loc/subclasses/:cls", async (req, res) => {
  try {
    const cls = String(req.params.cls || "").toUpperCase().replace(/[^A-Z]/g, "");
    if (!cls || cls.length !== 1) {
      return res.status(400).json({ ok: false, error: "class must be single letter A–Z" });
    }

    const classUri = `http://id.loc.gov/authorities/classification/${cls}`;
    const json = await fetchJsonLD(classUri);
    const nodes = toGraph(json);

    // Collect direct narrower via SKOS, if present on the class node
    const classNode = byId(nodes, classUri) || nodes.find(n => n?.["@id"]?.endsWith(`/classification/${cls}`));
    let childUris = [];
    if (classNode) {
      childUris = asArray(classNode[SKOS_NAR]).map(x => x?.["@id"]).filter(Boolean);
    }

    // Heuristic fallback: scan all nodes and pick those ending with /classification/Q[A-Z]
    if (!childUris.length) {
      childUris = nodes
        .map(n => n?.["@id"])
        .filter(id => typeof id === "string" && new RegExp(`/classification/${cls}[A-Z]$`).test(id));
    }

    const out = [];
    for (const uri of childUris) {
      try {
        const j = await fetchJsonLD(uri);
        const g = toGraph(j);
        const node = byId(g, uri) || g[0] || {};
        const code = (uri.split("/").pop() || "").toUpperCase();
        const title = englishLabelFrom(node) || code;
        // keep only same-class prefixes (QA, QB, etc.)
        if (code && code.startsWith(cls)) out.push({ code, title });
      } catch {
        // skip
      }
    }

    out.sort((a,b) => a.code.localeCompare(b.code));
    res.json({ ok: true, subclasses: out });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});


// GET /api/loc/third/:sub  → placeholder (LoC deeper levels are in PDFs)
app.get('/api/loc/third/:sub', async (req, res) => {
  res.json({ ok: true, items: [], note: "Third-level entries not available via HTML; PDF parsing needed." });
});

app.get("/api/loc/_probe", async (req, res) => {
  try {
    const j = await fetchJsonLD("http://id.loc.gov/authorities/classification");
    const nodes = toGraph(j);
    const ids = nodes.map(n => n?.["@id"]).filter(Boolean);
    res.json({ ok: true, nodes: nodes.length, sample: ids.slice(0,10) });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});


// simple liveness probe
app.get('/health', (_req, res) => res.json({ ok: true }));

// ===== start =====
const PORT = Number(process.env.PORT || 5000);
app.listen(PORT, '127.0.0.1', () => console.log(`API on :${PORT}`));
