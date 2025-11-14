// backend/server2.js
// Minimal probe: fetch top-level LoC classes (A–Z) and print code -> title.
// Requires: npm i node-fetch@3 cheerio
import fetch from "node-fetch";
import * as cheerio from "cheerio";

const OUTLINE_URL = "https://www.loc.gov/aba/cataloging/classification/lcco/";

function parseClassesFromHTML(html) {
  const $ = cheerio.load(html);
  const items = [];

  // The page has bullet items like: "A -- GENERAL WORKS"
  // We look for anchors under the main list and parse "CODE -- TITLE".
  $("a").each((_, a) => {
    const text = $(a).text().trim();
    const m = /^([A-Z])\s+--\s+(.+)$/.exec(text);
    if (m) {
      const code = m[1];
      const title = m[2]
        .replace(/\s+/g, " ")
        .replace(/\.$/, ""); // normalize
      items.push({ code, title });
    }
  });

  // De-duplicate and sort A→Z
  const seen = new Set();
  const deduped = items.filter(it => !seen.has(it.code) && seen.add(it.code));
  deduped.sort((a, b) => a.code.localeCompare(b.code));
  return deduped;
}

async function main() {
  try {
    process.stdout.write("Probing LoC outline… ");
    const r = await fetch(OUTLINE_URL, {
      headers: {
        "User-Agent": "AlexandriaReview/1.0 (+https://www.alexandriareview.org)",
        "Accept": "text/html",
      },
      redirect: "follow",
    });
    if (!r.ok) {
      console.error(`FAILED (${r.status})`);
      process.exit(1);
    }
    console.log("OK");

    const html = await r.text();
    const classes = parseClassesFromHTML(html);

    if (!classes.length) {
      console.log("No classes parsed from outline HTML.");
      process.exit(2);
    }

    // Pretty print one line
    console.log(
      "A–Z Classes:",
      classes.map(c => `${c.code} — ${c.title}`).join("  |  ")
    );

    // JSON summary (exactly what your frontend needs)
    console.log(
      "JSON summary:",
      JSON.stringify({ ok: true, count: classes.length, classes }, null, 2)
    );
  } catch (e) {
    console.error("Error:", e.message || String(e));
    process.exit(3);
  }
}

main();
