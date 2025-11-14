// backend/scripts/populate_topics.js
// Populate `topics` (A–Z) from LoC outline page: https://www.loc.gov/aba/cataloging/classification/lcco/

import 'dotenv/config';
import mysql from 'mysql2/promise';
import fetch from 'node-fetch';
import * as cheerio from 'cheerio';

const OUTLINE_URL = 'https://www.loc.gov/aba/cataloging/classification/lcco/';

// --- DB connect (Doteasy) ---
async function getPool() {
  const {
    DB_HOST, DB_PORT, DB_USER, DB_PASS, DB_NAME,
  } = process.env;

  if (!DB_HOST || !DB_USER || !DB_NAME) {
    throw new Error('Missing DB env vars. Ensure .env has DB_HOST, DB_USER, DB_PASS, DB_NAME.');
  }

  return mysql.createPool({
    host: DB_HOST,
    port: Number(DB_PORT || 3306),
    user: DB_USER,
    password: DB_PASS,
    database: DB_NAME,
    waitForConnections: true,
    connectionLimit: 5,
    charset: 'utf8mb4',
  });
}

// --- Scrape A–Z classes from LoC outline page ---
// Strategy: the page lists PDFs like lcco_a.pdf, lcco_b.pdf ... with visible titles.
// We look for <a> tags whose href matches /lcco_[a-z]\.pdf$/ and use nearby text as the title.
async function fetchTopClasses() {
  const r = await fetch(OUTLINE_URL, {
    headers: {
      'User-Agent': 'AlexandriaReview/1.0 (+https://www.alexandriareview.org)',
      'Accept': 'text/html,application/xhtml+xml',
    },
  });
  if (!r.ok) throw new Error(`LoC outline ${r.status}`);
  const html = await r.text();
  const $ = cheerio.load(html);

  const seen = new Set();
  const out = [];

  $('a[href]').each((_, a) => {
    const href = ($(a).attr('href') || '').trim();
    const m = /lcco_([a-z])\.pdf$/i.exec(href);
    if (!m) return;

    const code = m[1].toUpperCase(); // A..Z

    // Try to get a clean visible title:
    // 1) anchor text
    // 2) immediate parent <li> text
    // 3) next to the link (sibling text)
    let text = ($(a).text() || '').trim();

    // If anchor text is short/blank, try parent li or surrounding text
    if (!text || text.length < 2) {
      const li = $(a).closest('li');
      if (li.length) text = li.text().trim();
      if (!text) {
        // fallback: try parent element
        const p = $(a).parent();
        if (p.length) text = p.text().trim();
      }
    }

    // Normalize: strip multiple spaces and keep an uppercase section after dash if present
    text = text.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');

    // Frequently titles appear like: "Class L – Education"
    // Extract the part after the dash if present
    let title = text;
    const dash = /[-–—]\s*(.+)$/.exec(text);
    if (dash && dash[1]) {
      title = dash[1].trim();
    }

    // If still not clearly a title, hard fallback to common knowns for robustness (minimal list)
    const fallbacks = {
      A: 'GENERAL WORKS',
      B: 'PHILOSOPHY. PSYCHOLOGY. RELIGION',
      C: 'AUXILIARY SCIENCES OF HISTORY',
      D: 'HISTORY (GENERAL) AND HISTORY OF EUROPE, ASIA, AFRICA, AUSTRALIA, NEW ZEALAND, ETC.',
      E: 'HISTORY OF THE AMERICAS',
      F: 'HISTORY OF THE AMERICAS',
      G: 'GEOGRAPHY. ANTHROPOLOGY. RECREATION',
      H: 'SOCIAL SCIENCES',
      J: 'POLITICAL SCIENCE',
      K: 'LAW',
      L: 'EDUCATION',
      M: 'MUSIC AND BOOKS ON MUSIC',
      N: 'FINE ARTS',
      P: 'LANGUAGE AND LITERATURE',
      Q: 'SCIENCE',
      R: 'MEDICINE',
      S: 'AGRICULTURE',
      T: 'TECHNOLOGY',
      U: 'MILITARY SCIENCE',
      V: 'NAVAL SCIENCE',
      Z: 'BIBLIOGRAPHY. LIBRARY SCIENCE. INFORMATION RESOURCES (GENERAL)',
    };

    if (!title || title.length < 3 || /Class\s+[A-Z]\b/i.test(title)) {
      title = fallbacks[code] || title || `Class ${code}`;
    }

    // De-duplicate by code
    if (!seen.has(code)) {
      seen.add(code);
      out.push({ code, title: title.toUpperCase() });
    }
  });

  // Sort A..Z
  out.sort((a, b) => a.code.localeCompare(b.code));
  return out;
}

// --- Write to DB ---
async function upsertTopics(pool, rows) {
  if (!rows.length) return 0;
  const sql = `
    INSERT INTO topics (code, title)
    VALUES ${rows.map(() => '(?, ?)').join(', ')}
    ON DUPLICATE KEY UPDATE
      title = VALUES(title),
      updated_at = CURRENT_TIMESTAMP
  `;
  const params = rows.flatMap(r => [r.code, r.title]);
  const [result] = await pool.query(sql, params);
  return result.affectedRows || 0;
}

(async () => {
  try {
    console.log('Fetching LoC top-level classes…');
    const classes = await fetchTopClasses();
    console.log(`Found ${classes.length} classes:`);
    console.log(classes.map(c => `${c.code} — ${c.title}`).join(' | '));

    const pool = await getPool();
    const affected = await upsertTopics(pool, classes);
    await pool.end();

    console.log(`\nDB upsert complete. Rows affected: ${affected}`);
    console.log('Done.');
  } catch (e) {
    console.error('ERROR:', e.message);
    process.exitCode = 1;
  }
})();
