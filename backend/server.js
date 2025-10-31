// backend/server.js (ESM clean version)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import cors from 'cors';
import mysql from 'mysql2';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import libraryAuthRouter from './routes/libraryAuth.js';
import libraryAdminRouter from './routes/libraryAdmin.js';
import crypto from 'crypto';
import journalsRouter from './routes/journals.js';
import reviewerRouter from './routes/reviewerRoutes.js';

// Top of file (after imports), add:
process.on('unhandledRejection', (e) => { console.error('[UNHANDLED REJECTION]', e); });
process.on('uncaughtException', (e) => { console.error('[UNCAUGHT EXCEPTION]', e); });


// ----- resolve __dirname in ESM -----
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

// ----- env -----
dotenv.config({ path: path.join(__dirname, '../.env') });

// ----- config / flags -----
const DEBUG = process.env.DEBUG_API === '1';
const log = (...args) => { if (DEBUG) console.log('[DEBUG]', ...args); };

// ----- app & CORS -----
const app = express();

// trust proxy (needed for Secure cookies behind nginx)
app.set('trust proxy', 1);

// vary by origin for caches
app.use((req, res, next) => { res.setHeader('Vary', 'Origin'); next(); });

// CORS options
const ALLOWED_ORIGINS = new Set([
  'https://www.alexandriareview.org',
  'https://alexandriareview.org',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);


// --- CORS allowlist ---
const allowHost = (host) =>
  host === 'alexandriareview.org' ||
  host.endsWith('.alexandriareview.org');

const corsOptions = {
  origin(origin, cb) {
    // No-origin (curl/healthchecks) is okay
    if (!origin) return cb(null, true);
    try {
      const { hostname, protocol } = new URL(origin);
      const okProto = protocol === 'https:'; // you’re serving over https
      const okHost  = allowHost(hostname);
      const allowed = okProto && okHost;
      if (allowed) return cb(null, true);
      console.warn('[CORS] blocked origin:', origin);
      return cb(new Error(`CORS blocked: ${origin}`));
    } catch {
      console.warn('[CORS] bad origin header:', origin);
      return cb(new Error('CORS blocked: bad origin'));
    }
  },
  credentials: true,
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization','X-Requested-With','Accept'],
};

// Preflight first
const preflight = cors(corsOptions);
app.use((req, res, next) => {
  if (req.method === 'OPTIONS') {
    return preflight(req, res, () => res.sendStatus(204));
  }
  next();
});

// Apply CORS to real requests (must be BEFORE routes)
app.use(cors(corsOptions));


app.use((req, _res, next) => {
  if (process.env.DEBUG_API === '1') {
    if (req.method === 'OPTIONS') {
      console.log('[PREFLIGHT]', req.url,
        'Origin=', req.headers.origin,
        'ACR-Method=', req.headers['access-control-request-method'],
        'ACR-Headers=', req.headers['access-control-request-headers']);
    } else {
      console.log('[REQ]', req.method, req.url, 'Origin=', req.headers.origin || '');
    }
  }
  next();
});


// (then) parsers and logging
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
if (DEBUG) app.use((req, _res, next) => { console.log('[REQ]', req.method, req.url); next(); });

// ----- db pool (MySQL, not SQLite) -----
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

// health check connect-on-boot
db.getConnection((err, conn) => {
  if (err) {
    console.error('❌ MySQL connect failed:', err.code, err.message);
  } else {
    console.log('✅ Connected to DE MySQL (pool ready)');
    conn.release();
  }
});

// ----- mailer -----
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: Number(process.env.SMTP_PORT) === 465, // true for 465, false for 587/STARTTLS
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// check SMTP connection at startup
transporter.verify((err, success) => {
  if (err) {
    console.error('[MAIL:verify:error]', err.message);
  } else {
    console.log('[MAIL:verify] SMTP ready');
  }
});

const sendMail = async (to, subject, text) => {
  try {
    const info = await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      text,
    });
    console.log('[MAIL:sent]', info.messageId);
  } catch (err) {
    console.error('[MAIL:error]', err.message);
  }
};

// keep BASE_URL as-is
const BASE_URL = process.env.BASE_URL || 'https://alexandriareview.org';

// --- sessions (must be before routers) ---
app.use(session({
  name: 'ARSESS',
  secret: process.env.SESSION_SECRET || 'dev-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: true,              // required with SameSite=None
    sameSite: 'none',          // cross-site requests (www <-> ar-api)
    domain: '.alexandriareview.org', // share across subdomains
    maxAge: 30 * 60 * 1000,
  }
}));

// --- DEBUG: what session does the server see? ---
app.get('/api/debug/session', (req, res) => {
  const info = {
    sessionID: req.sessionID || null,
    hasSession: !!req.session,
    accountId: req.session?.accountId ?? null,
    libraryId: req.session?.libraryId ?? null,
    // origin we saw (useful to spot CORS mismatches)
    origin: req.get('Origin') || null,
    cookiePresent: !!req.headers.cookie,
  };
  if (process.env.DEBUG_API === '1') {
    console.log('[DEBUG:/api/debug/session]', info);
  }
  res.json(info);
});


// mount routers AFTER db & sessions
app.use('/api/journals', journalsRouter(db));
app.use('/api/libraries', libraryAdminRouter(db));
app.use('/api/library-auth', libraryAuthRouter(db, { sendMail, BASE_URL }));
app.use('/api',            libraryAdminRouter(db));          // <-- this line must exist
app.use('/api', reviewerRouter(db));

// ---------------------------------------

// quick DB ping
app.get('/api/health/db', (req, res) => {
  if (DEBUG) console.log('[DEBUG] /api/health/db hit');
  db.query('SELECT DATABASE() AS db, NOW() AS now', (err, rows) => {
    if (err) {
      console.error('[DEBUG] DB ping error:', err.code, err.message);
      return res.status(500).json({ db_connected: false, error: err.code || 'DB error' });
    }
    if (DEBUG) console.log('[DEBUG] DB ping ok:', rows[0]);
    return res.json({ db_connected: true, info: rows[0] });
  });
});

app.get('/api/health/authors', (req, res) => {
  if (DEBUG) console.log('[DEBUG] /api/health/authors hit');
  db.query("SHOW TABLES LIKE 'authors'", (err, tables) => {
    if (err) {
      console.error('[DEBUG] SHOW TABLES error:', err.code, err.message);
      return res.status(500).json({ ok: false, error: err.code });
    }
    const exists = tables && tables.length > 0;
    if (!exists) return res.json({ exists: false });
    db.query("SELECT COUNT(*) AS cnt FROM authors", (err2, rows) => {
      if (err2) {
        console.error('[DEBUG] COUNT authors error:', err2.code, err2.message);
        return res.status(500).json({ ok: false, error: err2.code });
      }
      if (DEBUG) console.log('[DEBUG] authors count:', rows[0].cnt);
      res.json({ exists: true, count: rows[0].cnt });
    });
  });
});


// ----- ORCID exchange -----
app.post('/api/orcid/exchange', async (req, res) => {
  try {
    // accept either { code, wallet } or { code, state: "<nonce>:<wallet>" }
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

    if (!code || !wallet) {
      return res.status(400).json({ error: 'missing code or wallet', debug: dbg });
    }

    const redirectUri = process.env.ORCID_REDIRECT_URI;
    dbg.redirect_uri = redirectUri;
    if (process.env.BACKEND_DEBUG === '1') {
      console.log(`[DEBUG] ORCID exchange using redirect_uri="${redirectUri}"`);
    }

    // Exchange code for token at ORCID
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

    if (!tokenResp.ok) {
      if (process.env.BACKEND_DEBUG === '1') {
        console.log('[DEBUG] ORCID token exchange failed:', { status: tokenResp.status, body: token });
      }
      return res.status(400).json({ error: token?.error || 'exchange failed', debug: dbg });
    }

    const orcidId = token?.orcid;
    dbg.orcid_id = orcidId || null;
    if (!orcidId) {
      if (process.env.BACKEND_DEBUG === '1') {
        console.log('[DEBUG] ORCID token missing orcid field:', token);
      }
      return res.status(500).json({ error: 'no orcid in token', debug: dbg });
    }

    const lowerWallet = String(wallet).toLowerCase();

    // Insert if not present (no UNIQUE needed)
    dbg.db_insert_attempted = true;
    db.query(
      `INSERT INTO authors (wallet, orcid_id, date_registered)
       SELECT ?, ?, NOW() FROM DUAL
       WHERE NOT EXISTS (SELECT 1 FROM authors WHERE wallet = ?)`,
      [lowerWallet, orcidId, lowerWallet],
      (err, result) => {
        if (err) {
          if (process.env.BACKEND_DEBUG === '1') {
            console.log('[DEBUG] DB error insert:', err);
          }
          return res.status(500).json({ error: 'DB error', debug: dbg });
        }
        dbg.db_affected_rows = result?.affectedRows || 0;
        dbg.created = dbg.db_affected_rows > 0;

        if (process.env.BACKEND_DEBUG === '1') {
          console.log('[DEBUG] ORCID linked OK:', { wallet: lowerWallet, orcidId, created: dbg.created });
        }

        // Success payload
        return res.json({ ok: true, created: dbg.created, orcid_id: orcidId, debug: dbg });
      }
    );
  } catch (e) {
    console.error('Server error in /api/orcid/exchange:', e);
    return res.status(500).json({ error: 'server error' });
  }
});


// ---------- Author API ----------

// GET /api/author/status?wallet=0x...
app.get('/api/author/status', (req, res) => {
  const wallet = String(req.query.wallet || '').trim().toLowerCase();
  if (!wallet) return res.status(400).json({ error: 'wallet_required' });

  db.query('SELECT wallet, orcid_id FROM authors WHERE wallet=?', [wallet], (err, rows) => {
    if (err) return res.status(500).json({ error: 'db_error' });
    if (!rows || !rows.length) return res.json({ exists: false });
    const a = rows[0];
    return res.json({
      exists: true,
      wallet: a.wallet,
      orcidId: a.orcid_id || null
    });
  });
});

// GET /api/check-author/:wallet
app.get('/api/check-author/:wallet', (req, res) => {
  const wallet = String(req.params.wallet || '').trim().toLowerCase();

  // Never cache this – we want fresh DB reads after ORCID insert
  res.setHeader('Cache-Control', 'no-store');

  if (DEBUG) console.log('[DEBUG] /api/check-author', wallet);

  db.query(
    'SELECT wallet, orcid_id FROM authors WHERE wallet = ? LIMIT 1',
    [wallet],
    (err, rows) => {
      if (err) {
        if (DEBUG) console.log('[DEBUG] check-author DB error:', err.code, err.message);
        return res.status(500).json({ error: 'db_error' });
      }
      if (!rows || rows.length === 0) {
        if (DEBUG) console.log('[DEBUG] check-author not found');
        return res.status(404).json({ exists: false });
      }
      const a = rows[0];
      if (DEBUG) console.log('[DEBUG] check-author hit', { wallet: a.wallet, orcid_id: a.orcid_id });
      return res.json({ exists: true, wallet: a.wallet, orcidId: a.orcid_id });
    }
  );
});


// POST /api/author/register { wallet, orcidId, displayName? }
app.post('/api/author/register', (req, res) => {
  const wallet = String(req.body?.wallet || '').trim().toLowerCase();
  const orcidId = String(req.body?.orcidId || '').trim() || null;
  const displayName = req.body?.displayName || null;

  if (!wallet || !orcidId) return res.status(400).json({ error: 'wallet_and_orcid_required' });

  if (DEBUG) console.log('[DEBUG] /api/author/register', { wallet, orcidId, displayName });

  db.query(
    `INSERT INTO authors (wallet, orcid_id)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE
       orcid_id = VALUES(orcid_id)`,
    [wallet, orcidId],
    (err, result) => {
      if (err) {
        console.error('[DEBUG] author/register DB error:', err.code, err.message);
        return res.status(500).json({ error: 'db_error' });
      }
      if (DEBUG) {
        console.log('[DEBUG] author/register upsert ok affectedRows=', result?.affectedRows);
      }
      return res.json({ ok: true });
    }
  );

});

// GET /api/author/orcid/login?wallet=0x...
// Returns the ORCID authorization URL (you can call this from the client)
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

  return res.json({ url: url.toString(), state });
});

// Alias: also accept /api/author/orcid/exchange by forwarding to your existing handler path
app.post('/api/author/orcid/exchange', (req, res, next) => {
  req.url = '/api/orcid/exchange';
  next();
});


// simple liveness probe
app.get('/health', (_req, res) => res.json({ ok: true }));

// ----- start -----
const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || '127.0.0.1';

app.listen(PORT, '127.0.0.1', () => console.log(`API on :${PORT}`));
