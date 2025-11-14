// backend/scripts/populate_lcc_from_pdfs.js
// Usage:
//   CLASS=L node backend/scripts/populate_lcc_from_pdfs.js
//   node backend/scripts/populate_lcc_from_pdfs.js --class=L

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import mysql from 'mysql2/promise';
import fetch from 'node-fetch';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const LCCO_BASE = 'https://www.loc.gov/aba/cataloging/classification/lcco/lcco_';

// ---------- helpers ----------
function pickClassFromArgs() {
  const env = (process.env.CLASS || '').trim().toUpperCase();
  const fromFlag = (() => {
    const i = process.argv.findIndex(a => a === '--class' || a === '-c');
    if (i > -1 && process.argv[i + 1]) return String(process.argv[i + 1]).trim().toUpperCase();
    const eq = process.argv.find(a => a.startsWith('--class='));
    if (eq) return String(eq.split('=')[1] || '').trim().toUpperCase();
    return '';
  })();
  const cls = (fromFlag || env).replace(/[^A-Z]/g, '');
  if (!cls || cls.length !== 1) {
    console.error('Usage: CLASS=<A..Z> node backend/scripts/populate_lcc_from_pdfs.js  OR  --class=<A..Z>');
    process.exit(1);
  }
  return cls;
}

async function getPool() {
  const { DB_HOST, DB_PORT, DB_USER, DB_PASS, DB_NAME } = process.env;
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

async function fetchPdfBuffer(url) {
  const r = await fetch(url, {
    headers: {
      'User-Agent': 'AlexandriaReview/1.0 (+https://www.alexandriareview.org)',
      'Accept': 'application/pdf',
    },
  });
  if (!r.ok) throw new Error(`Fetch PDF failed ${r.status} for ${url}`);
  return new Uint8Array(await r.arrayBuffer()); // pdf.js wants Uint8Array
}

function locateStandardFontsDir() {
  // Use explicit env if set
  if (process.env.PDFJS_FONTS_URL) {
    let href = process.env.PDFJS_FONTS_URL.trim();
    if (!href.endsWith('/')) href += '/';
    console.log(`[pdfjs] using fonts at: ${href}`);
    return href;
  }
  const candidates = [
    path.resolve('node_modules/pdfjs-dist/legacy/build/standard_fonts'),
    path.resolve('node_modules/pdfjs-dist/build/standard_fonts'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      let href = pathToFileURL(p).href;
      if (!href.endsWith('/')) href += '/';
      console.log(`[pdfjs] using fonts at: ${href}`);
      return href;
    }
  }
  const cdn = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/standard_fonts/';
  console.warn(`[pdfjs] standard_fonts directory not found locally; falling back to CDN: ${cdn}`);
  return cdn;
}

async function extractAllTextLines(pdfUint8) {
  const standardFontDataUrl = locateStandardFontsDir();
  const doc = await pdfjsLib.getDocument({
    data: pdfUint8,
    standardFontDataUrl,
  }).promise;

  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const text = tc.items.map(it => (it.str || '').trim()).join(' ').replace(/\s{2,}/g, ' ').trim();
    pages.push(text);
  }
  return pages; // per-page big strings
}

// ---------- parsers ----------
function parseSubtopicsFromText(allPages, topLetter) {
  // Scan ALL pages—some classes list subtopics after p.1
  const txt = allPages.join('\n');

  const out = [];
  const seen = new Set();

  // Variant 1: "LB — Theory and practice of education"
  const reDash = new RegExp(`\\b(${topLetter}[A-Z]?)\\s*[—-]\\s+([^\\n]+)`, 'g');
  let m;
  while ((m = reDash.exec(txt)) !== null) {
    const code = (m[1] || '').toUpperCase();
    const title = (m[2] || '').replace(/\s+/g, ' ').trim();
    if (code && title && !seen.has(code)) {
      seen.add(code);
      out.push({ code, title });
    }
  }

  // Variant 2: "LB    Theory and practice of education" (multi-space)
  const reSpace = new RegExp(`\\b(${topLetter}[A-Z]?)\\s{2,}([^\\n]+)`, 'g');
  while ((m = reSpace.exec(txt)) !== null) {
    const code = (m[1] || '').toUpperCase();
    const title = (m[2] || '').replace(/\s+/g, ' ').trim();
    if (code && title && !seen.has(code)) {
      if (!/^Class\s+[A-Z]\b/i.test(title)) {
        seen.add(code);
        out.push({ code, title });
      }
    }
  }

  // Ensure single-letter parent (L, Q, …) if visible
  if (!seen.has(topLetter)) {
    const mTop =
      new RegExp(`Class\\s+${topLetter}\\s*[—-]\\s*([A-Za-z].+)$`, 'mi').exec(txt) ||
      new RegExp(`\\b${topLetter}\\s+([A-Za-z].+)$`, 'mi').exec(allPages[0] || '');
    if (mTop && mTop[1]) {
      seen.add(topLetter);
      out.push({ code: topLetter, title: mTop[1].trim() });
    }
  }

  return out
    .map(x => ({ code: x.code.trim(), title: x.title.replace(/\s+/g, ' ').trim() }))
    .filter(x => x.code.length >= 1)
    .sort((a, b) => a.code.localeCompare(b.code));
}

function parseRangesFromText(allPages, topLetter) {
  const out = [];
  const txt = allPages.join('\n');

  // ex: LB5-45 General   |  LB3640 Something   |  L7-991 Education (General)
  const re = new RegExp(`\\b(${topLetter}[A-Z]?)\\s*(\\d+)(?:\\s*[-–]\\s*(\\d+))?\\s+([^\\n]+)`, 'g');

  let m;
  while ((m = re.exec(txt)) !== null) {
    const subcode = (m[1] || '').toUpperCase();
    const start = m[2];
    const end = m[3] ? m[3] : m[2];
    let title = (m[4] || '').trim();

    // Trim obvious trailing code blobs mistakenly glued onto title
    title = title.replace(/\s+[A-Z]{1,3}\d+.*$/, s => s.startsWith(' ') ? '' : s).trim();

    if (subcode.startsWith(topLetter) && /^\d+$/.test(start) && /^\d+$/.test(end)) {
      out.push({
        subtopic_code: subcode,
        start_code: String(start),
        end_code: String(end),
        title: title.replace(/\s+/g, ' ')
      });
    }
  }
  return out;
}

// ---------- DB writes ----------
async function upsertSubtopics(pool, topicCode, subs) {
  if (!subs.length) return 0;
  const sql = `
    INSERT INTO subtopics (topic_code, subtopic_code, title)
    VALUES ${subs.map(() => '(?, ?, ?)').join(', ')}
    ON DUPLICATE KEY UPDATE title = VALUES(title)
  `;
  const params = subs.flatMap(s => [topicCode, s.code, s.title]);
  const [result] = await pool.query(sql, params);
  return result.affectedRows || 0;
}

async function ensureSubtopicsExist(pool, topicCode, codesNeedingRows) {
  if (!codesNeedingRows.size) return 0;
  const rows = [...codesNeedingRows].map(code => ({ code, title: '(auto)' }));
  return upsertSubtopics(pool, topicCode, rows);
}

async function insertRanges(pool, topicCode, ranges) {
  if (!ranges.length) return 0;
  const sql = `
    INSERT INTO subsubtopics (topic_code, subtopic_code, start_code, end_code, title)
    VALUES ${ranges.map(() => '(?, ?, ?, ?, ?)').join(', ')}
    ON DUPLICATE KEY UPDATE title = VALUES(title)
  `;
  const params = ranges.flatMap(r => [topicCode, r.subtopic_code, r.start_code, r.end_code, r.title]);
  const [result] = await pool.query(sql, params);
  return result.affectedRows || 0;
}

// ---------- main ----------
(async () => {
  const cls = pickClassFromArgs(); // e.g., 'L'
  const pdfUrl = `${LCCO_BASE}${cls.toLowerCase()}.pdf`;

  console.log(`Class: ${cls}`);
  console.log(`PDF  : ${pdfUrl}`);

  const pool = await getPool();

  // (Optional) warn if parent topic not present
  const [rows] = await pool.query('SELECT code FROM topics WHERE code=?', [cls]);
  if (!rows.length) {
    console.warn(`[${cls}] Warning: parent topic not found in 'topics'. Continuing (FKs are coded).`);
  }

  // Parse PDF
  let pagesText;
  try {
    const u8 = await fetchPdfBuffer(pdfUrl);
    pagesText = await extractAllTextLines(u8);
  } catch (e) {
    console.error(`Fatal: ${e.message}`);
    process.exit(2);
  }

  // Subtopics + ranges
  const subtopics = parseSubtopicsFromText(pagesText, cls);
  const ranges = parseRangesFromText(pagesText, cls);

  console.log(`[${cls}] Subtopics detected: ${subtopics.length}`);
  console.log(`[${cls}] Sub-subtopic ranges detected: ${ranges.length}`);

  // 1) Upsert detected subtopics with titles
  const up1 = await upsertSubtopics(pool, cls, subtopics);

  // 2) Make sure every subtopic referenced by ranges has a parent row
  const knownCodes = new Set(subtopics.map(s => s.code));
  const needed = new Set(ranges.map(r => r.subtopic_code));
  for (const k of [...needed]) if (knownCodes.has(k)) needed.delete(k);
  const up2 = await ensureSubtopicsExist(pool, cls, needed);

  // 3) Insert ranges (now FKs will resolve)
  const up3 = await insertRanges(pool, cls, ranges);

  await pool.end();
  console.log(`[${cls}] Done. Upserted ${up1 + up2} subtopics (incl. auto), added ~${up3} range rows.`);
})().catch(e => {
  console.error('Fatal:', e);
  process.exit(1);
});
