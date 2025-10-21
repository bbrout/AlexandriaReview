// backend/routes/journals.js
import express from 'express';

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
    req.session?.library?.id;
  if (!libId) return res.status(401).json({ error: 'unauthorized' });
  req.libraryId = libId;
  next();
}

export default function journalsRouter(db) {
  const router = express.Router();

  // List journals for the logged-in library
  router.get('/', requireLibrary, (req, res) => {
    db.query(
      'SELECT id, name, slug, wallet_address, status, date_registered, updated_at FROM journals WHERE library_id=? ORDER BY name',
      [req.libraryId],
      (err, rows) => {
        if (err) return res.status(500).json({ error: 'db_error' });
        res.json({ journals: rows || [] });
      }
    );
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

  return router;
}
