// backend/routes/libraryAuth.js
import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

// CHANGE THIS SIGNATURE to accept opts with sendMail and BASE_URL
export function libraryAuthRouter(db, opts = {}) {
  const router = express.Router();
  const q = (sql, params = []) =>
    new Promise((res, rej) => db.query(sql, params, (e, r) => (e ? rej(e) : res(r))));

  // pull from opts, with safe defaults
  const {
    sendMail = null,
    BASE_URL = process.env.BASE_URL || 'https://www.alexandriareview.org',
  } = opts;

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

// POST /api/library-auth/register  { email, password }
router.post('/register', async (req, res) => {
  try {
    let { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'missing_credentials' });
    }

    email = String(email).trim().toLowerCase();

    // 1) Does this email already exist?
    const existing = await q(
      'SELECT id, status, email_verified_at FROM library_accounts WHERE email = ? LIMIT 1',
      [email]
    );
    if (existing.length) {
      return res.status(409).json({ error: 'email_exists' });
    }

    // 2) Create account in "pending" with verification token
    const password_hash = bcrypt.hashSync(password, 10);
    const verify_token = crypto.randomBytes(24).toString('hex');
    const verify_token_expires = new Date(Date.now() + 24 * 60 * 60 * 1000); // +24h

    await q(
      `INSERT INTO library_accounts
        (email, password_hash, status, verify_token, verify_token_expires, role, created_at)
       VALUES (?, ?, 'pending', ?, ?, 'owner', NOW())`,
      [email, password_hash, verify_token, verify_token_expires]
    );

    // 3) Send verification email (if mailer provided)
    if (typeof sendMail === 'function') {
      const link = `${BASE_URL}/library/verify?token=${verify_token}`;
      try {
        await sendMail(
          email,
          'Verify your library admin email',
          `Welcome to Alexandria Review!\n\nPlease verify your email by clicking:\n${link}\n\nThis link expires in 24 hours.`
        );
      } catch (e) {
        console.error('[MAIL:error register]', e.message);
        // do not fail the request; account was created
      }
    }

    return res.json({
      ok: true,
      message: 'Verification email sent. Please check your inbox.'
    });
  } catch (e) {
    console.error('register error:', e);
    return res.status(500).json({ error: 'server_error' });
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

// POST /api/library-auth/verify   { token }
router.post('/verify', async (req, res) => {
  try {
    const token = (req.body && req.body.token) ? String(req.body.token) : '';
    if (!token) return res.status(400).json({ error: 'missing_token' });

    // Look up account by token and make sure it hasn't expired
    const rows = await q(
      'SELECT id, email, status, email_verified_at, library_id, verify_token_expires FROM library_accounts WHERE verify_token = ? LIMIT 1',
      [token]
    );
    const acc = rows[0];
    if (!acc) return res.status(400).json({ error: 'invalid_or_expired' });
    if (acc.verify_token_expires && new Date(acc.verify_token_expires).getTime() < Date.now()) {
      return res.status(400).json({ error: 'invalid_or_expired' });
    }

    // Mark verified & activate
    await q(
      'UPDATE library_accounts SET status = "active", email_verified_at = NOW(), verify_token = NULL, verify_token_expires = NULL WHERE id = ?',
      [acc.id]
    );

    // Log the user in right away (session cookie)
    req.session.accountId = acc.id;
    req.session.libraryId = acc.library_id || null;

    req.session.save(err => {
      if (err) {
        console.error('session.save error after verify:', err);
        return res.status(500).json({ error: 'session_error' });
      }
      return res.json({ ok: true });
    });
  } catch (e) {
    console.error('verify error:', e);
    return res.status(500).json({ error: 'server_error' });
  }
});

// POST /api/library-auth/logout
router.post('/logout', (req, res) => {
  // destroy the server session
  req.session?.destroy(() => {
    // clear the cookie with the same attributes you set in server.js
    // (adjust the name and options to match your session middleware)
    res.clearCookie('connect.sid', {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });
    return res.json({ ok: true });
  });
});


  return router;
}
export default libraryAuthRouter;

