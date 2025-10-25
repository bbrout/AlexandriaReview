// backend/routes/libraryAdmin.js
import express from 'express';

export default function libraryAdminRouter(db) {
  const router = express.Router();
  const q = (sql, params=[]) => new Promise((res, rej) => db.query(sql, params, (e,r)=>e?rej(e):res(r)));

  // ✅ minimal auth
  function ensureAuth(req, res, next) {
    if (!req.session?.accountId) return res.status(401).json({ error: 'unauthorized' });
    next();
  }

  // ✅ journals list: 200 + [] when no library yet
  router.get('/journals', ensureAuth, async (req, res) => {
    try {
      const { libraryId } = req.session || {};
      if (!libraryId) return res.json([]);     // <-- important
      const rows = await q(
        'SELECT id, name, slug, wallet_address FROM journals WHERE library_id = ? ORDER BY id DESC',
        [libraryId]
      );
      res.json(rows);
    } catch (e) {
      console.error('journals list error:', e);
      res.status(500).json({ error: 'server error' });
    }
  });

  // ✅ create library and update session.libraryId
  router.post('/libraries', ensureAuth, async (req, res) => {
    try {
      const { name, admin_email, display_name, website_url, policy_url, terms_url, privacy_url, tagline, logo_url, theme, } = req.body || {};
      const { accountId } = req.session || {};
      if (!name || !admin_email) return res.status(400).json({ error: 'name and admin_email required' });

      const slug = String(name).toLowerCase().trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

      const result = await q(
        `INSERT INTO libraries
        (name, slug, status, admin_email, display_name, tagline, logo_url,
          website_url, policy_url, terms_url, privacy_url, theme, created_at)
        VALUES (?, ?, "active", ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          name,
          slug,
          admin_email,
          display_name || null,
          tagline || null,
          logo_url || null,
          website_url || null,
          policy_url || null,
          terms_url || null,
          privacy_url || null,
          theme || null
        ]
      );

      const newId = result.insertId;

      // attach account to new library
      await q('UPDATE library_accounts SET library_id = ? WHERE id = ?', [newId, accountId]);

      // update session immediately
      req.session.libraryId = newId;
      req.session.save(err => {
        if (err) {
          console.error('session.save error after library create:', err);
          return res.status(500).json({ error: 'session_error' });
        }
        res.json({ ok: true, id: newId, slug });
      });
    } catch (e) {
      console.error('create library error:', e);
      res.status(500).json({ error: 'server error' });
    }
  });

  // (your other routes e.g., POST /journals, PATCH, etc.)

// PATCH /api/libraries/me — update current library profile
router.patch('/libraries/me', ensureAuth, async (req, res) => {
  try {
    const { libraryId } = req.session || {};
    if (!libraryId) return res.status(400).json({ error: 'no_library' });

    const allowed = ['name','admin_email','display_name','tagline','logo_url','website_url','policy_url','terms_url','privacy_url','theme','status'];
    const fields = [];
    const values = [];
    for (const k of allowed) {
      if (k in req.body) { fields.push(`${k} = ?`); values.push(req.body[k] ?? null); }
    }
    if (!fields.length) return res.json({ ok: true });

    fields.push('updated_at = NOW()');
    await q(`UPDATE libraries SET ${fields.join(', ')} WHERE id = ?`, [...values, libraryId]);
    const row = (await q('SELECT * FROM libraries WHERE id = ?', [libraryId]))[0];
    res.json({ ok: true, library: row });
  } catch (e) {
    console.error('update library error:', e);
    res.status(500).json({ error: 'server_error' });
  }
});


  return router;
}
