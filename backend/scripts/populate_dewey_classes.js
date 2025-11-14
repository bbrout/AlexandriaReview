// ESM version
// Usage (from project root): node backend/scripts/populate_dewey_classes.js

import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from project root (../../ from this script)
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

function requireEnv(name) {
  const v = process.env[name];
  if (!v || !String(v).trim()) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return v;
}

const CLASSES = [
  { code: "000", name: "Computer science, information & general works" },
  { code: "100", name: "Philosophy & psychology" },
  { code: "200", name: "Religion" },
  { code: "300", name: "Social sciences" },
  { code: "400", name: "Language" },
  { code: "500", name: "Science" },
  { code: "600", name: "Technology" },
  { code: "700", name: "Arts & recreation" },
  { code: "800", name: "Literature" },
  { code: "900", name: "History & geography" },
];

async function main() {
  const host = requireEnv("DB_HOST");
  const user = requireEnv("DB_USER");
  const password = requireEnv("DB_PASS");
  const database = requireEnv("DB_NAME");
  const port = process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306;

  const conn = await mysql.createConnection({
    host,
    port,
    user,
    password,
    database,
    multipleStatements: true,
    charset: "utf8mb4",
  });

  try {
    await conn.beginTransaction();

    await conn.execute(`
      CREATE TABLE IF NOT EXISTS dewey_class (
        code VARCHAR(16) NOT NULL,
        name VARCHAR(255) NOT NULL,
        PRIMARY KEY (code)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const upsertSQL = `
      INSERT INTO dewey_class (code, name)
      VALUES (?, ?)
      ON DUPLICATE KEY UPDATE name = VALUES(name)
    `;

    for (const { code, name } of CLASSES) {
      await conn.execute(upsertSQL, [String(code).padStart(3, "0"), name.trim()]);
    }

    await conn.commit();
    console.log(`Inserted/updated ${CLASSES.length} Dewey main classes into dewey_class.`);
  } catch (err) {
    await conn.rollback();
    console.error("Failed to populate dewey_class:", err.message);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
