// backend/routes/journals.js
import express from 'express';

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

  // Create a journal for the logged-in library
  router.post('/', requireLibrary, (req, res) => {
    const { name, contact_email } = req.body || {};
    if (!name || String(name).trim() === '')
      return res.status(400).json({ error: 'name_required' });

    const slug = slugify(name);
    const payload = {
      library_id: req.libraryId,
      name: String(name).trim(),
      slug,
      contact_email: contact_email || null,
    };

    db.query(
      'INSERT INTO journals (library_id, name, slug, contact_email) VALUES (?, ?, ?, ?)',
      [payload.library_id, payload.name, payload.slug, payload.contact_email],
      (err, result) => {
        if (err) {
          // Duplicate slug within this library
          if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'duplicate_slug', slug });
          }
          return res.status(500).json({ error: 'db_error' });
        }
        res.status(201).json({
          ok: true,
          id: result.insertId,
          name: payload.name,
          slug,
        });
      }
    );
  });

  // Set or update the journal wallet
  router.patch('/:id/wallet', requireLibrary, (req, res) => {
    const id = Number(req.params.id || 0);
    const wallet = String(req.body?.wallet || '').trim().toLowerCase();

    if (!id) return res.status(400).json({ error: 'invalid_id' });
    if (!/^0x[a-f0-9]{40}$/.test(wallet))
      return res.status(400).json({ error: 'invalid_wallet' });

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
