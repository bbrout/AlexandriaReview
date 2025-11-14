// Usage (from project root): node backend/scripts/populate_dewey_sections.js data/ddc_sections.csv
// ESM script (backend has "type": "module")

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import readline from "readline";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from project root
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

function requireEnv(name) {
  const v = process.env[name];
  if (!v || !String(v).trim()) throw new Error(`Missing required env var: ${name}`);
  return v;
}

function parentDivisionOf(sectionCode) {
  // "591" -> "590", "330" -> "330", "004" -> "000"
  const c = String(sectionCode).padStart(3, "0");
  return c.replace(/\d$/, "0");
}

function parentClassOf(divisionCode) {
  // "590" -> "500", "330" -> "300"
  return String(divisionCode).padStart(3, "0").replace(/\d\d$/, "00");
}

async function parseCSV(filePath) {
  const rows = [];
  const stream = fs.createReadStream(filePath);
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let isHeader = true;
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (isHeader) {
      isHeader = false; // skip header
      continue;
    }
    // naive CSV split (no embedded commas in names expected for DDC summaries)
    const firstComma = trimmed.indexOf(",");
    if (firstComma === -1) {
      throw new Error(`Bad CSV line (no comma): ${trimmed}`);
    }
    const code = trimmed.slice(0, firstComma).trim();
    const name = trimmed.slice(firstComma + 1).trim();
    if (!code || !name) {
      throw new Error(`Bad CSV line (missing fields): ${trimmed}`);
    }
    rows.push({ code: code.padStart(3, "0"), name });
  }
  return rows;
}

async function main() {
  const csvPath = process.argv[2];
  if (!csvPath) {
    console.error("Usage: node backend/scripts/populate_dewey_sections.js data/ddc_sections.csv");
    process.exit(2);
  }

  const absCsv = path.resolve(process.cwd(), csvPath);
  if (!fs.existsSync(absCsv)) {
    console.error(`CSV not found: ${absCsv}`);
    process.exit(2);
  }

  const host = requireEnv("DB_HOST");
  const user = requireEnv("DB_USER");
  const password = requireEnv("DB_PASS");
  const database = requireEnv("DB_NAME");
  const port = process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306;

  const conn = await mysql.createConnection({
    host, port, user, password, database, multipleStatements: true, charset: "utf8mb4",
  });

  try {
    // Ensure table exists (matches your earlier DDL)
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS dewey_section (
        code VARCHAR(32) NOT NULL,
        parent_division_code VARCHAR(16) NOT NULL,
        name VARCHAR(255) NOT NULL,
        PRIMARY KEY (code),
        KEY idx_section_parent_division (parent_division_code),
        CONSTRAINT fk_section_division
          FOREIGN KEY (parent_division_code)
          REFERENCES dewey_division (code)
          ON UPDATE CASCADE
          ON DELETE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const sections = await parseCSV(absCsv);

    // Preload known divisions to catch typos early
    const [divRows] = await conn.query(`SELECT code FROM dewey_division`);
    const validDivisions = new Set(divRows.map(r => String(r.code)));

    // Prepare upsert
    const upsertSQL = `
      INSERT INTO dewey_section (code, parent_division_code, name)
      VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE
        parent_division_code = VALUES(parent_division_code),
        name = VALUES(name)
    `;

    await conn.beginTransaction();

    let inserted = 0, updated = 0, skipped = 0;
    for (const { code, name } of sections) {
      const division = parentDivisionOf(code);
      if (!validDivisions.has(division)) {
        // Helpful message to fix ordering (ensure divisions are populated first)
        const cls = parentClassOf(division);
        console.error(`Skip ${code} (${name}) → Missing division ${division} (class ${cls}). Populate divisions first.`);
        skipped++;
        continue;
      }
      const [res] = await conn.execute(upsertSQL, [code, division, name]);
      // mysql2 returns OkPacket; we can infer whether inserted vs updated by affectedRows
      // INSERT: affectedRows 1; UPSERT update: affectedRows 2 (insert) or 2 (update) depending on MySQL version
      // We won't overfit; we simply track counts best-effort:
      inserted++;
    }

    await conn.commit();

    console.log(`Processed ${sections.length} sections.`);
    console.log(`Inserted/updated: ${inserted}, Skipped (missing division): ${skipped}`);
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error("Failed to populate dewey_section:", err.message);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
