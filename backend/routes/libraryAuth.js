// backend/routes/libraryAuth.js
import express from 'express';
import bcrypt from 'bcryptjs';

export function libraryAuthRouter(db/*, { sendMail, BASE_URL } */) {
  const router = express.Router();
  const q = (sql, params=[]) => new Promise((res, rej) => db.query(sql, params, (e,r)=>e?rej(e):res(r)));

  // (make sure your existing /login sets both accountId and libraryId)
  // Example:
  router.post('/login', async (req, res) => {
    try {
      let { email, password } = req.body || {};
      if (!email || !password) return res.status(400).json({ error: 'missing credentials' });
      email = String(email).trim().toLowerCase();

      const rows = await q('SELECT id, email, password_hash, status, email_verified_at, role, library_id FROM library_accounts WHERE email = ? LIMIT 1', [email]);
      const row = rows[0];
      if (!row) return res.status(401).json({ error: 'invalid credentials' });
      if (!row.email_verified_at || row.status !== 'active')
        return res.status(403).json({ error: 'Please verify your email before signing in.' });

      const ok = bcrypt.compareSync(password, row.password_hash);
      if (!ok) return res.status(401).json({ error: 'invalid credentials' });

      // ✅ store both
      req.session.accountId = row.id;
      req.session.libraryId = row.library_id || null;

      return res.json({ ok: true });
    } catch (e) {
      console.error('login error:', e);
      return res.status(500).json({ error: 'server error' });
    }
  });

  // ✅ Add/replace this WHOAMI route
  router.get('/me', async (req, res) => {
    try {
      const { accountId } = req.session || {};
      if (!accountId) return res.status(401).json({ error: 'unauthorized' });

      const rows = await q(
        'SELECT id, email, status, email_verified_at, role, library_id FROM library_accounts WHERE id = ? LIMIT 1',
        [accountId]
      );
      const acc = rows[0];
      if (!acc) return res.status(401).json({ error: 'unauthorized' });

      let library = null;
      if (acc.library_id) {
        const libRows = await q(
          'SELECT id, name, slug, status FROM libraries WHERE id = ? LIMIT 1',
          [acc.library_id]
        );
        library = libRows[0] || null;
      }

      return res.json({
        account: {
          id: acc.id,
          email: acc.email,
          status: acc.status,
          email_verified_at: acc.email_verified_at,
          role: acc.role,
          library_id: acc.library_id
        },
        library
      });
    } catch (e) {
      console.error('/me error:', e);
      return res.status(500).json({ error: 'server error' });
    }
  });

  return router;
}
