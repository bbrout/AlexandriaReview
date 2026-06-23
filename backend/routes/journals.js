// backend/routes/journals.js
import express from 'express';
import { runJournalMarketSummary } from "../lib/marketCore.js";
import crypto from "crypto";

// helper
const normWallet = (w) => String(w || '').trim().toLowerCase();

// simple eth address check (0x + 40 hex)
const isEth = (w) => /^0x[0-9a-f]{40}$/.test(normWallet(w));

// very tiny slugify (enough for names like "Alexandria Review Journal")
function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

// Require a logged-in library account; we expect library_id in session
function requireLibrary(req, res, next) {
  const libId =
    req.session?.account?.library_id ??
    req.session?.library_id ??
    req.session?.libraryId ??         // ✅ your actual session key
    req.session?.library?.id;
  if (!libId) return res.status(401).json({ error: 'unauthorized' });
  req.libraryId = libId;
  next();
}

export default function journalsRouter(db, deps = {}) {

  const { sendMail, BASE_URL } = deps;
  const router = express.Router();

  // Promise-based pool for code that expects mysql2/promise
  const dbPromise = db.promise();

  // If you still want a helper, keep it promise-style:
 // callback-style helper, same pattern as reviewerRoutes.js
  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );

async function triggerMarketClearForJournal(journalId) {
  try {
    const summary = await runJournalMarketSummary(db, journalId, {
      sendMail,
      BASE_URL,
    });

    if (summary && summary.ok) {
      console.log(
        `[MARKET] clear for journal ${journalId} done; ` +
          `segment=${summary.segmentClass}/${summary.segmentDiv}, ` +
          `lowestAsk=${summary.lowestAsk}, highestBid=${summary.highestBid}`
      );
    }
  } catch (err) {
    console.error(
      `[MARKET] clear for journal ${journalId} failed:`,
      err
    );
  }
}


  const normStr = (v) => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s === "" ? null : s;
  };

  const extractSections = (row) => {
    const raw = [
      row.section_code1,
      row.section_code2,
      row.section_code3,
      row.section_code4,
      row.section_code5,
    ];
    const set = new Set();
    for (const v of raw) {
      const s = normStr(v);
      if (s) set.add(s);
    }
    return set;
  };

  const subjectsCompatible = (a, b) => {
    const classA = normStr(a.class_code);
    const classB = normStr(b.class_code);
    if (!classA || !classB) return false;
    if (classA !== classB) return false;

    const divA = normStr(a.division_code);
    const divB = normStr(b.division_code);

    // Symmetric division rule:
    // - both null -> ok
    // - one null -> ok (broad vs specific)
    // - both non-null and equal -> ok
    // - else -> incompatible
    if (divA && divB && divA !== divB) {
      return false;
    }

    const secA = extractSections(a);
    const secB = extractSections(b);

    if (secA.size === 0 && secB.size === 0) return true;
    if (secA.size === 0 || secB.size === 0) return true;

    // both non-empty: require non-empty intersection
    for (const s of secA) {
      if (secB.has(s)) return true;
    }
    return false;
  };

  // Guard: must be logged in via Library Portal
  function requireLibrarySession(req, res, next) {
    if (!req.session || !req.session.libraryId) {
      return res.status(401).json({ ok: false, error: "unauthorized" });
    }
    next();
  }


  // --- OJS helpers ---
  const trimBase = (u) => String(u || "").trim().replace(/\/+$/, "");

  const toIntOrNull = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

async function fetchJSON(url, headers = {}, timeoutMs = 15000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ac.signal });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(t);
  }
}

async function verifyOJS({ baseUrl, token, declaredAuth = 'bearer', timeoutMs = 15000 }) {
  const base = trimBase(baseUrl);
  if (!base) throw new Error('missing_base_url');
  if (!token) throw new Error('missing_token');

  const apiRoot = `${base}/api/v1`;
  const tryHeaders = [];

  // try declared first
  if (declaredAuth === 'bearer') {
    tryHeaders.push({ kind: 'bearer', headers: { 'Authorization': `Bearer ${token}` } });
    tryHeaders.push({ kind: 'x-api-key', headers: { 'X-API-Key': token } });
  } else if (declaredAuth === 'x-api-key') {
    tryHeaders.push({ kind: 'x-api-key', headers: { 'X-API-Key': token } });
    tryHeaders.push({ kind: 'bearer', headers: { 'Authorization': `Bearer ${token}` } });
  } else {
    // cookie not supported for automation; still try bearer/x-api-key in case they mis-declared
    tryHeaders.push({ kind: 'bearer', headers: { 'Authorization': `Bearer ${token}` } });
    tryHeaders.push({ kind: 'x-api-key', headers: { 'X-API-Key': token } });
  }

  let detected = null;
  let sections = null;
  let issues = null;

  // probe with sections endpoint (publications read requires auth)
  for (const h of tryHeaders) {
    const r = await fetchJSON(`${apiRoot}/sections`, h.headers, timeoutMs);
    if (r.ok) {
      detected = h.kind;
      sections = Array.isArray(r.data?.items) ? r.data.items : (Array.isArray(r.data) ? r.data : []);
      break;
    }
    // 401/403 → try next header
  }

  if (!detected) {
    return { ok: false, detectedAuthMethod: null, sections: [], issues: [], error: 'auth_failed' };
  }

  // try issues (may require permissions; tolerate failure)
  const rIssues = await fetchJSON(`${apiRoot}/issues`, tryHeaders.find(x => x.kind === detected).headers, timeoutMs);
  if (rIssues.ok) {
    issues = Array.isArray(rIssues.data?.items) ? rIssues.data.items : (Array.isArray(rIssues.data) ? rIssues.data : []);
  } else {
    issues = [];
  }

  // normalize minimal fields
  const normSections = sections.map(s => ({
    id: s?.id ?? s?.sectionId ?? null,
    title: (s?.title && (s.title.en || s.title.en_US || s.title)) || s?.name || `Section ${s?.id ?? ''}`.trim(),
  })).filter(s => s.id != null);

  const normIssues = issues.map(i => ({
    id: i?.id ?? i?.issueId ?? null,
    title: (i?.title && (i.title.en || i.title.en_US || i.title)) || i?.name || `Issue ${i?.id ?? ''}`.trim(),
    status: i?.status ?? null,
  })).filter(i => i.id != null);

  return { ok: true, detectedAuthMethod: detected, sections: normSections, issues: normIssues };
}

  // ---- Helper: load a reviewer–journal proposal for this journal ----
  async function loadProposalForJournal(proposalId, journalId) {
    const rows = await q(
      `
      SELECT
        id,
        reviewer_id,
        journal_id,
        agreed_percent,
        status,
        status_reason,
        proposal_expires_at,
        created_by,
        created_at,
        last_status_at
      FROM reviewer_journal_blacklist
      WHERE id = ?
        AND journal_id = ?
      LIMIT 1
      `,
      [proposalId, journalId]
    );
    return rows[0] || null;
  }




  // List journals for the logged-in library
  router.get('/', requireLibrary, (req, res) => {
    db.query(
//      'SELECT id, name, slug, wallet_address, status, date_registered, updated_at FROM journals WHERE library_id=? ORDER BY name',
      'SELECT id, name, slug, wallet_address, status, created_at AS date_registered, updated_at FROM journals WHERE library_id=? ORDER BY name',

      [req.libraryId],
      (err, rows) => {
        if (err) return res.status(500).json({ error: 'db_error' });
        res.json({ journals: rows || [] });
      }
    );
  });

// POST /api/journals/verify  — verify OJS without a journal id
router.post('/verify', requireLibrary, async (req, res) => {
  try {
    const {
      ojs_base_url,
      ojs_api_token,
      ojs_auth_method = 'bearer',
      ojs_version_reported = null,
      ojs_timeout_ms = 15000,
    } = req.body || {};

    if (!ojs_base_url || !ojs_api_token) {
      return res.status(400).json({ ok: false, error: 'base_url_and_token_required' });
    }

    const result = await verifyOJS({
      baseUrl: ojs_base_url,
      token: ojs_api_token,
      declaredAuth: ojs_auth_method,
      timeoutMs: Number(ojs_timeout_ms) || 15000,
    });

    // mirror the shape used elsewhere
    return res.status(result.ok ? 200 : 400).json(result);
  } catch (e) {
    console.error('temp verify error:', e);
    return res.status(500).json({ ok: false, error: 'server_error' });
  }
});

// GET /api/journals/verify-pending/:token
router.get('/verify-pending/:token', async (req, res) => {
  const token = String(req.params.token || '').trim();

  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).send('Invalid verification token.');
  }

  try {
    const rows = await q(
      `SELECT *
       FROM journals_pending
       WHERE verification_token = ?
         AND status = 'pending_verification'
       LIMIT 1`,
      [token]
    );

    if (!rows.length) {
      return res.status(404).send('Verification link not found.');
    }

    const p = rows[0];

    if (new Date(p.verification_expires_at).getTime() < Date.now()) {
      await q(
        `UPDATE journals_pending
         SET status = 'expired', updated_at = NOW()
         WHERE id = ?`,
        [p.id]
      );

      return res.status(410).send('Verification link has expired.');
    }

    const result = await q(
      `INSERT INTO journals
       (
         library_id,
         name,
         slug,
         status,
         contact_email,
         wallet_address,

         ojs_base_url,
         ojs_version_reported,
         ojs_auth_method,
         ojs_api_token,
         ojs_section_default_id,
         ojs_section_unacceptable_id,
         ojs_publish_mode,
         publication_frequency_days,
         ojs_issue_default_id,
         ojs_galley_label_default,
         ojs_enabled,
         ojs_timeout_ms,
         ojs_contact_email,
         ojs_notes,

         created_at,
         updated_at
       )
       VALUES
       (
         ?, ?, ?, 'draft', ?, ?,

         ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,

         NOW(),
         NOW()
       )`,
      [
        p.library_id,
        p.name,
        p.slug,
        p.contact_email,
        p.wallet_address,

        p.ojs_base_url,
        p.ojs_version_reported,
        p.ojs_auth_method,
        p.ojs_api_token,
        p.ojs_section_default_id,
        p.ojs_section_unacceptable_id,
        p.ojs_publish_mode,
        p.publication_frequency_days,
        p.ojs_issue_default_id,
        p.ojs_galley_label_default,
        p.ojs_enabled,
        p.ojs_timeout_ms,
        p.ojs_contact_email,
        p.ojs_notes,
      ]
    );

    await q(
      `DELETE FROM journals_pending WHERE id = ?`,
      [p.id]
    );

    const frontendBase =
      process.env.FRONTEND_BASE_URL || 'https://alexandriareview.org';

    return res.redirect(
      `${frontendBase}/library/journal/dashboard?journal_verified=1&journal_id=${result.insertId}`
    );
  } catch (e) {
    console.error('verify pending journal error:', e);

    if (e?.code === 'ER_DUP_ENTRY') {
      return res.status(409).send('Journal name is already registered.');
    }

    return res.status(500).send('Could not verify journal registration.');
  }
});


// POST /api/journals/:id/ojs/verify
router.post('/:id/ojs/verify', requireLibrary, async (req, res) => {
  try {
    const id = Number(req.params.id || 0);
    if (!id) return res.status(400).json({ error: 'invalid_id' });

    // ensure journal belongs to this library
    db.query('SELECT id, library_id FROM journals WHERE id=? AND library_id=?', [id, req.libraryId], async (err, rows) => {
      if (err) return res.status(500).json({ error: 'db_error' });
      if (!rows || !rows.length) return res.status(404).json({ error: 'not_found' });

      const {
        ojs_base_url,
        ojs_api_token,
        ojs_auth_method = 'bearer',
        ojs_version_reported = null,
        ojs_timeout_ms = 15000,
      } = req.body || {};

      if (!ojs_base_url || !ojs_api_token) {
        return res.status(400).json({ error: 'base_url_and_token_required' });
      }

      let result;
      try {
        result = await verifyOJS({
          baseUrl: ojs_base_url,
          token: ojs_api_token,
          declaredAuth: ojs_auth_method,
          timeoutMs: Number(ojs_timeout_ms) || 15000,
        });
      } catch (e) {
        // record failed handshake
        db.query(
          'UPDATE journals SET ojs_last_handshake_at=NOW(), ojs_last_handshake_status=? WHERE id=?',
          ['fail', id],
          () => res.status(400).json({ error: e?.message || 'verify_failed' })
        );
        return;
      }

      // audit fields (do NOT persist secrets here unless you want to; we only log status)
      db.query(
        'UPDATE journals SET ojs_last_handshake_at=NOW(), ojs_last_handshake_status=?, ojs_detected_auth_method=? WHERE id=?',
        [result.ok ? 'ok' : 'fail', result.detectedAuthMethod || null, id],
        () => {
          if (!result.ok) return res.status(400).json(result);
          res.json(result);
        }
      );
    });
  } catch (e) {
    console.error('ojs verify error:', e);
    res.status(500).json({ error: 'server_error' });
  }
});
// POST /api/journals/register-pending
// Full journal registration. Saves to journals_pending and sends verification email.
// Does NOT create a journals row until email verification succeeds.
router.post('/register-pending', requireLibrary, async (req, res) => {
  const b = req.body || {};

  const name = String(b.name || '').trim();
  const contactEmail = String(b.contact_email || '').trim();
  const wallet = normWallet(b.wallet_address);

  if (!name) return res.status(400).json({ error: 'name_required' });

  if (!contactEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    return res.status(400).json({ error: 'valid_contact_email_required' });
  }

  if (!wallet || !isEth(wallet)) {
    return res.status(400).json({ error: 'invalid_wallet' });
  }

  const slug = slugify(name);

  const baseUrl = trimBase(b.ojs_base_url || '');
  const token = String(b.ojs_api_token || '').trim();
  const authMeth = b.ojs_auth_method || 'bearer';
  const versionRep = String(b.ojs_version_reported || '').trim() || null;

  if (!baseUrl || !token) {
    return res.status(400).json({ error: 'base_url_and_token_required' });
  }

  if (!['bearer', 'x-api-key', 'cookie'].includes(authMeth)) {
    return res.status(400).json({ error: 'invalid_auth_method' });
  }

  const enabled = b.ojs_enabled ? 1 : 0;
  if (!enabled) {
    return res.status(400).json({ error: 'ojs_automation_required' });
  }

  const sectionDefault = toIntOrNull(b.ojs_section_default_id);
  const sectionUnacceptable = toIntOrNull(b.ojs_section_unacceptable_id);

  if (!sectionDefault || !sectionUnacceptable) {
    return res.status(400).json({ error: 'section_ids_required' });
  }

  const publishMode = b.ojs_publish_mode === 'issue' ? 'issue' : 'continuous';

  const issueDefault =
    publishMode === 'issue'
      ? toIntOrNull(b.ojs_issue_default_id)
      : null;

  if (publishMode === 'issue' && !issueDefault) {
    return res.status(400).json({ error: 'issue_id_required' });
  }

  const effectiveFrequencyDays =
    publishMode === 'continuous'
      ? 0
      : toIntOrNull(b.publication_frequency_days);

  if (
    publishMode === 'issue' &&
    (!effectiveFrequencyDays || effectiveFrequencyDays <= 0)
  ) {
    return res.status(400).json({ error: 'publication_frequency_required' });
  }

  const galleyLabel = String(b.ojs_galley_label_default || 'PDF').trim().slice(0, 50);
  const timeoutMs = toIntOrNull(b.ojs_timeout_ms) || 15000;
  const ojsContact = String(b.ojs_contact_email || '').trim() || null;
  const notes = String(b.ojs_notes || '').trim() || null;

  const verificationToken = crypto.randomBytes(32).toString('hex');

  try {
    const existing = await q(
      `SELECT id FROM journals WHERE name = ? LIMIT 1`,
      [name]
    );

    if (existing.length) {
      return res.status(409).json({ error: 'journal_name_already_registered' });
    }

    const pending = await q(
      `SELECT id
       FROM journals_pending
       WHERE name = ?
         AND status = 'pending_verification'
         AND verification_expires_at > NOW()
       LIMIT 1`,
      [name]
    );

    if (pending.length) {
      return res.status(409).json({ error: 'journal_name_pending_verification' });
    }

    const result = await q(
      `INSERT INTO journals_pending
       (
         library_id,
         name,
         slug,
         contact_email,
         wallet_address,
         status,
         verification_token,
         verification_expires_at,

         ojs_base_url,
         ojs_version_reported,
         ojs_auth_method,
         ojs_api_token,
         ojs_section_default_id,
         ojs_section_unacceptable_id,
         ojs_publish_mode,
         publication_frequency_days,
         ojs_issue_default_id,
         ojs_galley_label_default,
         ojs_enabled,
         ojs_timeout_ms,
         ojs_contact_email,
         ojs_notes
       )
       VALUES
       (
         ?, ?, ?, ?, ?,
         'pending_verification',
         ?,
         DATE_ADD(NOW(), INTERVAL 24 HOUR),

         ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       )`,
      [
        req.libraryId,
        name,
        slug,
        contactEmail,
        wallet,
        verificationToken,

        baseUrl,
        versionRep,
        authMeth,
        token,
        sectionDefault,
        sectionUnacceptable,
        publishMode,
        effectiveFrequencyDays,
        issueDefault,
        galleyLabel,
        enabled,
        timeoutMs,
        ojsContact,
        notes,
      ]
    );

    const publicBase =
      process.env.PUBLIC_BASE_URL || 'https://alexandriareview.org';

    const verifyUrl =
      `${publicBase}/api/journals/verify-pending/${verificationToken}`;

    if (typeof sendMail === 'function') {
      await sendMail(
        contactEmail,
        'Alexandria Review – Verify journal registration',
        [
          `A journal registration was submitted for: ${name}`,
          '',
          'Please verify this journal contact email within 24 hours:',
          '',
          verifyUrl,
          '',
          'The journal will not be registered until this email address is verified.',
          '',
          'If you did not request this registration, ignore this email.',
          '',
          'Sincerely,',
          'Alexandria Review',
        ].join('\n')
      );
    }

    return res.status(201).json({
      ok: true,
      pending: true,
      pending_id: result.insertId,
      message: 'Verification email sent.',
    });
  } catch (e) {
    console.error('journals register-pending error:', e);

    if (e?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'duplicate_pending_or_journal_name' });
    }

    return res.status(500).json({ error: 'db_error' });
  }
});
  // Create a journal for the logged-in library (wallet required)
  router.post('/', requireLibrary, (req, res) => {
    const { name, contact_email, wallet_address, status = 'draft' } = req.body || {};

    if (!name || String(name).trim() === '')
      return res.status(400).json({ error: 'name_required' });

    // slug from name (you already have slugify)
    const slug = slugify(name);

    // validate wallet (ETH 0x + 40 hex), and normalize to lowercase
    if (!wallet_address || !isEth(wallet_address)) {
      return res.status(400).json({ error: 'invalid_wallet' });
    }
    const wallet = normWallet(wallet_address);

    // optional: validate status if you use ENUM('draft','active','archived')
    const allowedStatus = new Set(['draft', 'active', 'archived']);
    const safeStatus = allowedStatus.has(status) ? status : 'draft';

    // Attempt insert; DB-level unique(slug per library) should catch duplicates
    db.query(
    `INSERT INTO journals (library_id, name, slug, status, contact_email, wallet_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
    [req.libraryId, String(name).trim(), slug, safeStatus, contact_email || null, wallet],
    (err, result) => {
      if (err) {
        if (err.code === 'ER_DUP_ENTRY') {
          return res.status(409).json({ error: 'duplicate_slug', slug });
        }
        console.error('journals create db_error:', err);
        return res.status(500).json({ error: 'db_error' });
      }
      return res.status(201).json({
        ok: true,
        id: result.insertId,
        name: String(name).trim(),
        slug,
        status: safeStatus,
        wallet_address: wallet
      });
    }
  );
});

// PUT /api/journals/:id/ojs  — save OJS settings
router.put('/:id/ojs', requireLibrary, (req, res) => {
  const id = Number(req.params.id || 0);
  if (!id) return res.status(400).json({ error: 'invalid_id' });

  db.query(
    'SELECT id FROM journals WHERE id=? AND library_id=?',
    [id, req.libraryId],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'db_error' });
      if (!rows || !rows.length) return res.status(404).json({ error: 'not_found' });

      const b = req.body || {};

      const baseUrl = trimBase(b.ojs_base_url || '');
      const token = (b.ojs_api_token || '').trim();
      const authMeth = b.ojs_auth_method || 'bearer';
      const versionRep = (b.ojs_version_reported || '').trim() || null;

      if (!baseUrl || !token) {
        return res.status(400).json({ error: 'base_url_and_token_required' });
      }

      if (!['bearer', 'x-api-key', 'cookie'].includes(authMeth)) {
        return res.status(400).json({ error: 'invalid_auth_method' });
      }

      const enabled = b.ojs_enabled ? 1 : 0;
      if (!enabled) {
        return res.status(400).json({
          error: 'ojs_automation_required',
        });
      }

      const sectionDefault = toIntOrNull(b.ojs_section_default_id);
      const sectionUnacceptable = toIntOrNull(b.ojs_section_unacceptable_id);

      if (!sectionDefault || !sectionUnacceptable) {
        return res.status(400).json({ error: 'section_ids_required' });
      }

      const publishMode = b.ojs_publish_mode === 'issue' ? 'issue' : 'continuous';

      const issueDefault =
        publishMode === 'issue'
          ? toIntOrNull(b.ojs_issue_default_id)
          : null;

      if (publishMode === 'issue' && !issueDefault) {
        return res.status(400).json({ error: 'issue_id_required' });
      }

      const effectiveFrequencyDays =
        publishMode === 'continuous'
          ? 0
          : toIntOrNull(b.publication_frequency_days);

      if (
        publishMode === 'issue' &&
        (!effectiveFrequencyDays || effectiveFrequencyDays <= 0)
      ) {
        return res.status(400).json({
          error: 'publication_frequency_required',
        });
      }

      const galleyLabel = (b.ojs_galley_label_default || 'PDF').trim().slice(0, 50);
      const timeoutMs = toIntOrNull(b.ojs_timeout_ms) || 15000;
      const contact = (b.ojs_contact_email || '').trim() || null;
      const notes = (b.ojs_notes || '').trim() || null;

      db.query(
        `UPDATE journals SET
          ojs_base_url = ?,
          ojs_version_reported = ?,
          ojs_auth_method = ?,
          ojs_api_token = ?,
          ojs_section_default_id = ?,
          ojs_section_unacceptable_id = ?,
          ojs_publish_mode = ?,
          publication_frequency_days = ?,
          ojs_issue_default_id = ?,
          ojs_galley_label_default = ?,
          ojs_enabled = ?,
          ojs_timeout_ms = ?,
          ojs_contact_email = ?,
          ojs_notes = ?,
          updated_at = NOW()
         WHERE id = ?`,
        [
          baseUrl,
          versionRep,
          authMeth,
          token,
          sectionDefault,
          sectionUnacceptable,
          publishMode,
          effectiveFrequencyDays,
          issueDefault,
          galleyLabel,
          enabled,
          timeoutMs,
          contact,
          notes,
          id,
        ],
        (err2) => {
          if (err2) return res.status(500).json({ error: 'db_error' });
          return res.json({
            ok: true,
            id,
            publication_frequency_days: effectiveFrequencyDays,
            ojs_enabled: true,
          });
        }
      );
    }
  );
});


  // Set or update the journal wallet
  router.patch('/:id/wallet', requireLibrary, (req, res) => {
    const id = Number(req.params.id || 0);
    const rawWallet = req.body?.wallet ?? req.body?.wallet_address;
    const wallet = normWallet(rawWallet);
    if (!id) return res.status(400).json({ error: 'invalid_id' });
    if (!isEth(wallet)) return res.status(400).json({ error: 'invalid_wallet' });
    // Ensure the journal belongs to the logged-in library
    db.query(
      'UPDATE journals SET wallet_address=?, updated_at=NOW() WHERE id=? AND library_id=?',
      [wallet, id, req.libraryId],
      (err, result) => {
        if (err) return res.status(500).json({ error: 'db_error' });
        if (!result.affectedRows)
          return res.status(404).json({ error: 'not_found' });
        res.json({ ok: true, id, wallet });
      }
    );
  });

// Delete a journal (must belong to library)
router.delete('/:id', requireLibrary, (req, res) => {
  const id = Number(req.params.id || 0);
  if (!id) return res.status(400).json({ error: 'invalid_id' });

  db.query(
    'DELETE FROM journals WHERE id=? AND library_id=?',
    [id, req.libraryId],
    (err, result) => {
      if (err) return res.status(500).json({ error: 'db_error' });
      if (!result.affectedRows) return res.status(404).json({ error: 'not_found' });
      res.json({ ok: true });
    }
  );
});

  // ----------------------------------------------------------
  // Journal terms (Dewey + percentage ask)
  //
  // Table: journal_terms
  //   id, journal_id, version, initial_ask_percent,
  //   class_code, division_code,
  //   section_code1..section_code5,
  //   max_gas_price_gwei, created_at
  //
  // Routes:
  //   GET  /api/journals/:id/terms   -> latest version
  //   POST /api/journals/:id/terms   -> create new version
  // ----------------------------------------------------------

  // GET /api/journals/:id/terms  — latest terms for this journal
  router.get('/:id/terms', requireLibrary, async (req, res) => {
    try {
      const journalId = Number(req.params.id || 0);
      if (!journalId) {
        return res.status(400).json({ ok: false, error: 'invalid_journal_id' });
      }

      // Ensure journal belongs to this library
      const [jrows] = await db
        .promise()
        .query(
          'SELECT id, library_id FROM journals WHERE id=? AND library_id=?',
          [journalId, req.libraryId]
        );

      if (!jrows || !jrows.length) {
        return res.status(404).json({ ok: false, error: 'journal_not_found' });
      }

      const [rows] = await db
        .promise()
        .query(
          `
          SELECT
            id,
            journal_id,
            version,
            initial_ask_percent,
            class_code,
            division_code,
            section_code1,
            section_code2,
            section_code3,
            section_code4,
            section_code5,
            max_gas_price_gwei,
            created_at
          FROM journal_terms
          WHERE journal_id = ?
          ORDER BY version DESC
          LIMIT 1
          `,
          [journalId]
        );

      if (!rows || !rows.length) {
        // "No terms yet" is not an error; frontend can show setup form
        return res.json({ ok: true, terms: null });
      }

      return res.json({ ok: true, terms: rows[0] });
    } catch (e) {
      console.error('GET /api/journals/:id/terms error', e);
      return res.status(500).json({ ok: false, error: 'server_error' });
    }
  });

  // POST /api/journals/:id/terms  — create new terms version
  router.post('/:id/terms', requireLibrary, async (req, res) => {
    try {
      const journalId = Number(req.params.id || 0);
      if (!journalId) {
        return res.status(400).json({ ok: false, error: 'invalid_journal_id' });
      }

      // Ensure journal belongs to this library
      const [jrows] = await db
        .promise()
        .query(
          'SELECT id, library_id FROM journals WHERE id=? AND library_id=?',
          [journalId, req.libraryId]
        );
      if (!jrows || !jrows.length) {
        return res.status(404).json({ ok: false, error: 'journal_not_found' });
      }

      const body = req.body || {};
      const {
        initial_ask_percent,
        class_code,
        division_code,
        section_codes = [],
        max_gas_price_gwei,
      } = body;

      // ----- validation -----
      const pct = Number(initial_ask_percent);
      if (Number.isNaN(pct) || pct < 0 || pct > 50) {
        return res.status(400).json({
          ok: false,
          error: 'initial_ask_percent_must_be_between_0_and_50',
        });
      }

      const classCode = String(class_code || '').trim();
      const divisionCode = String(division_code || '').trim();
      if (!classCode || !divisionCode) {
        return res.status(400).json({
          ok: false,
          error: 'class_code_and_division_code_required',
        });
      }

      let secs = Array.isArray(section_codes) ? section_codes : [];
      secs = secs
        .map((s) => String(s || '').trim())
        .filter((s) => s.length > 0);
      // unique + max 5
      secs = [...new Set(secs)].slice(0, 5);

      const sec1 = secs[0] || null;
      const sec2 = secs[1] || null;
      const sec3 = secs[2] || null;
      const sec4 = secs[3] || null;
      const sec5 = secs[4] || null;

      let gas = max_gas_price_gwei != null ? Number(max_gas_price_gwei) : 50.0;
      if (Number.isNaN(gas) || gas <= 0) {
        gas = 50.0;
      }

      // determine next version
      const [[vrow]] = await db
        .promise()
        .query(
          'SELECT COALESCE(MAX(version), 0) AS max_version FROM journal_terms WHERE journal_id=?',
          [journalId]
        );
      const nextVersion = (vrow?.max_version || 0) + 1;

      // insert terms
      const [result] = await db
        .promise()
        .query(
          `
          INSERT INTO journal_terms (
            journal_id,
            version,
            initial_ask_percent,
            class_code,
            division_code,
            section_code1,
            section_code2,
            section_code3,
            section_code4,
            section_code5,
            max_gas_price_gwei,
            created_at
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?, NOW())
          `,
          [
            journalId,
            nextVersion,
            pct,
            classCode,
            divisionCode,
            sec1,
            sec2,
            sec3,
            sec4,
            sec5,
            gas,
          ]
        );

      // re-read inserted row
      const [rows] = await db
        .promise()
        .query('SELECT * FROM journal_terms WHERE id=?', [
          result.insertId,
        ]);

      return res.status(201).json({
        ok: true,
        terms: rows && rows[0] ? rows[0] : null,
      });
    } catch (e) {
      console.error('POST /api/journals/:id/terms error', e);
      return res.status(500).json({ ok: false, error: 'server_error' });
    }
  });

  // ======================================================
  // Journal market: asks
  // URL base: /api/journals/:journalId/market/ask
  // ======================================================

  // GET: current market ask for this journal
  router.get("/:journalId/market/ask", requireLibrarySession, async (req, res) => {
    try {
      const journalId = Number(req.params.journalId || 0);
      if (!journalId) {
        return res.status(400).json({ ok: false, error: "invalid_journal_id" });
      }

      const rows = await q(
        `SELECT
           id,
           journal_id,
           percent_to_journal,
           max_gas_price_gwei,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5,
           created_at
         FROM journal_market_asks
         WHERE journal_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [journalId]
      );

      if (!rows.length) {
        return res.status(404).json({
          ok: false,
          error: "no_market_ask",
          message: "This journal has no active ask in the market.",
        });
      }

      return res.json({
        ok: true,
        inMarket: true,
        ask: rows[0],
      });
    } catch (e) {
      console.error("GET /journals/:journalId/market/ask error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // POST: publish latest journal_terms as a market ask
  router.post("/:journalId/market/ask", requireLibrarySession, async (req, res) => {
    try {
      const journalId = Number(req.params.journalId || 0);
      if (!journalId) {
        return res.status(400).json({ ok: false, error: "invalid_journal_id" });
      }

      // find latest journal_terms
      const termsRows = await q(
        `SELECT
           initial_ask_percent,
           max_gas_price_gwei,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5
         FROM journal_terms
         WHERE journal_id = ?
         ORDER BY version DESC, id DESC
         LIMIT 1`,
        [journalId]
      );

      if (!termsRows.length) {
        return res.status(400).json({
          ok: false,
          error: "no_terms_found",
          message: "This journal has no terms defined yet.",
        });
      }

      const t = termsRows[0];

      // ensure only one ask per journal
      await q("DELETE FROM journal_market_asks WHERE journal_id = ?", [journalId]);

      await q(
        `INSERT INTO journal_market_asks (
           journal_id,
           percent_to_journal,
           max_gas_price_gwei,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5,
           created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          journalId,
          t.initial_ask_percent,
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

      // 🔁 NEW: clear market for this journal’s segment in the background
      await triggerMarketClearForJournal(journalId);

      return res.json({ ok: true });
    } catch (e) {
      console.error("POST /journals/:journalId/market/ask error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // PUT: update current ask percent_to_journal
  router.put("/:journalId/market/ask", requireLibrarySession, async (req, res) => {
    try {
      const journalId = Number(req.params.journalId || 0);
      if (!journalId) {
        return res.status(400).json({ ok: false, error: "invalid_journal_id" });
      }

      let { percent_to_journal } = req.body || {};
      const pct = Number(percent_to_journal);

      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        return res.status(400).json({
          ok: false,
          error: "invalid_percent_to_journal",
        });
      }

      const result = await q(
        "UPDATE journal_market_asks SET percent_to_journal = ? WHERE journal_id = ?",
        [pct, journalId]
      );

      if (!result.affectedRows) {
        return res.status(404).json({
          ok: false,
          error: "no_market_ask",
        });
      }

      // 🔁 NEW: after a successful update, clear this journal’s segment
      await triggerMarketClearForJournal(journalId);

      return res.json({ ok: true, percent_to_journal: pct });
    } catch (e) {
      console.error("PUT /journals/:journalId/market/ask error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // DELETE: withdraw journal from market (remove ask)
  router.delete("/:journalId/market/ask", requireLibrarySession, async (req, res) => {
    try {
      const journalId = Number(req.params.journalId || 0);
      if (!journalId) {
        return res.status(400).json({ ok: false, error: "invalid_journal_id" });
      }

      const result = await q(
        "DELETE FROM journal_market_asks WHERE journal_id = ?",
        [journalId]
      );

      if (!result.affectedRows) {
        return res.status(404).json({
          ok: false,
          error: "no_market_ask",
          message: "No active market ask found to delete.",
        });
      }

      // 🔁 NEW: after a successful delete, clear this journal’s segment
      await triggerMarketClearForJournal(journalId);

      return res.json({
        ok: true,
        message: "Journal has been withdrawn from the reviewer market.",
      });
    } catch (e) {
      console.error("DELETE /journals/:journalId/market/ask error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // GET /api/journals/:journalId/market/view
  // Returns blind market view for a given journal:
  // - actorInMarket (does this journal have an active ask)
  // - actorAskPct
  // - lowestAskPct (in this subject scope, including self)
  // - highestBidPct (reviewer bids compatible with this journal, excluding blacklist)
  // - actorInTheMoney (is actorAskPct == lowestAskPct)
  router.get("/:journalId/market/view", requireLibrarySession, async (req, res) => {
    try {
      const journalId = Number(req.params.journalId || 0);
      if (!Number.isFinite(journalId) || journalId <= 0) {
        return res.status(400).json({ ok: false, error: "invalid_journal_id" });
      }

      // 1) Load this journal's active ask (if any) from journal_market_asks
      const actorAsks = await q(
        `SELECT
           journal_id,
           percent_to_journal,
           max_gas_price_gwei,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5
         FROM journal_market_asks
         WHERE journal_id = ?
         ORDER BY created_at DESC
         LIMIT 1`,
        [journalId]
      );

      const actorAsk = actorAsks[0] || null;
      const actorInMarket = !!actorAsk;

      if (!actorAsk) {
        // Journal is not in the market at all; still compute overall best prices
        // but actorAskPct and actorInTheMoney will reflect that.
      }

      // We need some subject context to compute compatibility. If the journal
      // has no ask, we can't derive a subject, so we just compute global
      // best numbers with no subject filter.
      let subjectContext = null;
      if (actorAsk) {
        subjectContext = {
          class_code: actorAsk.class_code,
          division_code: actorAsk.division_code,
          section_code1: actorAsk.section_code1,
          section_code2: actorAsk.section_code2,
          section_code3: actorAsk.section_code3,
          section_code4: actorAsk.section_code4,
          section_code5: actorAsk.section_code5,
        };
      }

      // 2) Load all journal asks and filter by subject compatibility
      const allAsks = await q(
        `SELECT
           journal_id,
           percent_to_journal,
           max_gas_price_gwei,
           class_code,
           division_code,
           section_code1,
           section_code2,
           section_code3,
           section_code4,
           section_code5
         FROM journal_market_asks`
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

      // 3) Load reviewer bids, excluding blacklist pairs for *this* journal,
      // then filter by subject compatibility, then find highest bid.
      const allBids = await q(
        `SELECT
           b.reviewer_id,
           b.percent_to_journal,
           b.max_gas_price_gwei,
           b.class_code,
           b.division_code,
           b.section_code1,
           b.section_code2,
           b.section_code3,
           b.section_code4,
           b.section_code5
         FROM reviewer_market_bids b
         WHERE NOT EXISTS (
           SELECT 1
           FROM reviewer_journal_blacklist x
           WHERE x.reviewer_id = b.reviewer_id
             AND x.journal_id = ?
         )`,
        [journalId]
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

      const actorAskPct = actorAsk
        ? Number(actorAsk.percent_to_journal)
        : null;

      const actorInTheMoney =
        actorInMarket &&
        lowestAskPct !== null &&
        actorAskPct === lowestAskPct;

      return res.json({
        ok: true,
        actorInMarket,
        actorAskPct,
        lowestAskPct,
        highestBidPct,
        actorInTheMoney,
      });
    } catch (e) {
      console.error("GET /:journalId/market/view error:", e);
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

  // -----------------------------------------------------------
  // GET /api/journals/:journalId/market/status
  // Returns:
  //   - inMarket: whether THIS journal has an active ask
  //   - lowestAsk: the globally lowest ask (very naive for now)
  //   - highestBid: the globally highest bid (very naive for now)
  // -----------------------------------------------------------
  router.get("/:journalId/market/status", requireLibrarySession, async (req, res) => {
    try {
      const journalId = Number(req.params.journalId || 0);
      const libraryId = req.session.libraryId;

      if (!journalId || !Number.isFinite(journalId)) {
        return res.status(400).json({ ok: false, error: "bad_journal_id" });
      }

      // Make sure this journal actually belongs to the logged-in library
      const journals = await q(
        `SELECT id
           FROM journals
          WHERE id = ? AND library_id = ?`,
        [journalId, libraryId]
      );
      if (!journals.length) {
        return res
          .status(404)
          .json({ ok: false, error: "journal_not_found_or_not_owned" });
      }

      // Is THIS journal currently in the market?
      const askRows = await q(
        `SELECT *
           FROM journal_market_asks
          WHERE journal_id = ?
          ORDER BY created_at DESC
          LIMIT 1`,
        [journalId]
      );
      const inMarket = askRows.length > 0;

      // Naive global lowest ask (we'll add Dewey + blacklist pruning later)
      const lowestAskRows = await q(
        `SELECT jma.*
           FROM journal_market_asks jma
          ORDER BY jma.percent_to_journal ASC, jma.created_at ASC
          LIMIT 1`
      );
      const lowestAsk = lowestAskRows[0] || null;

      // Naive global highest bid
      const highestBidRows = await q(
        `SELECT rmb.*
           FROM reviewer_market_bids rmb
          ORDER BY rmb.percent_to_journal DESC, rmb.created_at ASC
          LIMIT 1`
      );
      const highestBid = highestBidRows[0] || null;

      return res.json({
        ok: true,
        inMarket,
        lowestAsk,
        highestBid,
      });
    } catch (err) {
      console.error("GET /:journalId/market/status error:", err);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // POST /api/journals/:journalId/market/proposals/:proposalId/accept
  // Journal decides to accept a pending proposal.
  router.post(
    "/:journalId/market/proposals/:proposalId/accept",
    requireLibrarySession,
    async (req, res) => {
      try {
        const journalId = Number(req.params.journalId || 0);
        const proposalId = Number(req.params.proposalId || 0);

        if (!journalId || !proposalId) {
          return res.status(400).json({ ok: false, error: "invalid_ids" });
        }

        const proposal = await loadProposalForJournal(proposalId, journalId);
        if (!proposal) {
          return res
            .status(404)
            .json({ ok: false, error: "proposal_not_found" });
        }

        const currentStatus = proposal.status;

        // Once blacklisted or active, nothing more can happen.
        if (currentStatus === "blacklisted" || currentStatus === "active") {
          return res.status(409).json({
            ok: false,
            error: "proposal_already_final",
            status: currentStatus,
            status_reason: proposal.status_reason || null,
          });
        }

        // Journal accepts
        if (currentStatus === "pending") {
          // First vote: journal accepts, reviewer has not yet accepted.
          await q(
            `
            UPDATE reviewer_journal_blacklist
            SET status = 'J_accepted'
            WHERE id = ?
            `,
            [proposalId]
          );

          console.log(
            "[MAIL:journal_accept_pending] Would notify reviewer",
            proposal.reviewer_id,
            "for proposal",
            proposalId
          );

          return res.json({ ok: true, status: "J_accepted" });
        }

        if (currentStatus === "R_accepted") {
          // Second vote: reviewer already accepted, now journal accepts → trade active.
          await q(
            `
            UPDATE reviewer_journal_blacklist
            SET status = 'active'
            WHERE id = ?
            `,
            [proposalId]
          );

          // Flip journal to active once a contract becomes active.
          await q(
            `
            UPDATE journals
            SET status='active', updated_at=NOW()
            WHERE id=? AND status='draft'
            `,
            [journalId]
          );

          console.log(
            "[MAIL:journal_accept_complete] Would notify reviewer",
            proposal.reviewer_id,
            "and journal",
            proposal.journal_id,
            "for proposal",
            proposalId
          );

          return res.json({ ok: true, status: "active" });
        }

        if (currentStatus === "J_accepted") {
          // Journal already accepted; nothing more to do.
          return res.json({ ok: true, status: "J_accepted" });
        }

        // Any other status (should not happen if we keep the state machine tight)
        return res.status(400).json({
          ok: false,
          error: "invalid_status_for_accept",
          status: currentStatus,
        });
      } catch (err) {
        console.error(
          "POST /journals/:journalId/market/proposals/:proposalId/accept error:",
          err
        );
        return res.status(500).json({ ok: false, error: "server_error" });
      }
    }
  );
  // POST /api/journals/:journalId/market/proposals/:proposalId/reject
  // Journal rejects the proposal.
  router.post(
    "/:journalId/market/proposals/:proposalId/reject",
    requireLibrarySession,
    async (req, res) => {
      try {
        const journalId = Number(req.params.journalId || 0);
        const proposalId = Number(req.params.proposalId || 0);

        if (!journalId || !proposalId) {
          return res.status(400).json({ ok: false, error: "invalid_ids" });
        }

        const proposal = await loadProposalForJournal(proposalId, journalId);
        if (!proposal) {
          return res
            .status(404)
            .json({ ok: false, error: "proposal_not_found" });
        }

        const currentStatus = proposal.status;
        const currentReason = proposal.status_reason || null;

        // If already final, we don't mutate again.
        if (currentStatus === "blacklisted" || currentStatus === "active") {
          return res.status(409).json({
            ok: false,
            error: "proposal_already_final",
            status: currentStatus,
            status_reason: currentReason,
          });
        }

        let newStatus = currentStatus;
        let newReason = currentReason;

        if (currentStatus === "pending") {
          // First vote is rejection from journal → blacklist, blame = J_rejected.
          newStatus = "blacklisted";
          newReason = "J_rejected";
        } else if (currentStatus === "R_accepted") {
          // Reviewer previously accepted, now journal rejects → blacklist.
          // We keep the blame as "both" to reflect the conflict.
          newStatus = "blacklisted";
          newReason = "both";
        } else if (currentStatus === "J_accepted") {
          // Journal previously accepted then rejects – treat as blacklist J_rejected.
          newStatus = "blacklisted";
          newReason = "J_rejected";
        } else {
          // Any other strange state
          return res.status(400).json({
            ok: false,
            error: "invalid_status_for_reject",
            status: currentStatus,
          });
        }

        await q(
          `
          UPDATE reviewer_journal_blacklist
          SET status = ?,
              status_reason = ?
          WHERE id = ?
          `,
          [newStatus, newReason, proposalId]
        );

        // TODO: send email to reviewer:
        //  "The journal has rejected the proposal; you are now mutually blacklisted."
        console.log(
          "[MAIL:journal_reject] Would notify reviewer",
          proposal.reviewer_id,
          "for proposal",
          proposalId,
          "status=",
          newStatus,
          "reason=",
          newReason
        );

        return res.json({
          ok: true,
          status: newStatus,
          status_reason: newReason,
        });
      } catch (err) {
        console.error(
          "POST /journals/:journalId/market/proposals/:proposalId/reject error:",
          err
        );
        return res.status(500).json({ ok: false, error: "server_error" });
      }
    }
  );


  return router;
}
