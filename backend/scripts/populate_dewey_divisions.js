// Usage (from project root): node backend/scripts/populate_dewey_divisions.js
// ESM script (backend has "type": "module")

import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from project root
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

function requireEnv(name) {
  const v = process.env[name];
  if (!v || !String(v).trim()) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return v;
}

// Dewey Divisions (3-digit codes ending with 0)
const DIVISIONS = [
  // 000 – Computer science, information & general works
  { code: "000", name: "Computer science, information & general works" },
  { code: "010", name: "Bibliographies" },
  { code: "020", name: "Library & information sciences" },
  { code: "030", name: "Encyclopedias & books of facts" },
  { code: "040", name: "Unassigned" },
  { code: "050", name: "Magazines, journals & serials" },
  { code: "060", name: "Associations, organizations & museums" },
  { code: "070", name: "News media, journalism & publishing" },
  { code: "080", name: "Quotations" },
  { code: "090", name: "Manuscripts & rare books" },

  // 100 – Philosophy & psychology
  { code: "100", name: "Philosophy & psychology" },
  { code: "110", name: "Metaphysics" },
  { code: "120", name: "Epistemology" },
  { code: "130", name: "Parapsychology & occultism" },
  { code: "140", name: "Specific philosophical schools" },
  { code: "150", name: "Psychology" },
  { code: "160", name: "Logic" },
  { code: "170", name: "Ethics" },
  { code: "180", name: "Ancient, medieval & Eastern philosophy" },
  { code: "190", name: "Modern Western & other non-Eastern philosophy" },

  // 200 – Religion
  { code: "200", name: "Religion" },
  { code: "210", name: "Philosophy & theory of religion" },
  { code: "220", name: "Bible" },
  { code: "230", name: "Christianity & Christian theology" },
  { code: "240", name: "Christian practice & observance" },
  { code: "250", name: "Christian orders & local church" },
  { code: "260", name: "Social & ecclesiastical theology" },
  { code: "270", name: "History of Christianity" },
  { code: "280", name: "Christian denominations" },
  { code: "290", name: "Other religions" },

  // 300 – Social sciences
  { code: "300", name: "Social sciences" },
  { code: "310", name: "Statistics" },
  { code: "320", name: "Political science" },
  { code: "330", name: "Economics" },
  { code: "340", name: "Law" },
  { code: "350", name: "Public administration & military science" },
  { code: "360", name: "Social problems & services; associations" },
  { code: "370", name: "Education" },
  { code: "380", name: "Commerce, communications & transport" },
  { code: "390", name: "Customs, etiquette & folklore" },

  // 400 – Language
  { code: "400", name: "Language" },
  { code: "410", name: "Linguistics" },
  { code: "420", name: "English & Old English (Anglo-Saxon)" },
  { code: "430", name: "Germanic languages; German" },
  { code: "440", name: "Romance languages; French" },
  { code: "450", name: "Italian, Romanian & related languages" },
  { code: "460", name: "Spanish & Portuguese languages" },
  { code: "470", name: "Italic languages; Latin" },
  { code: "480", name: "Hellenic languages; Classical Greek" },
  { code: "490", name: "Other languages" },

  // 500 – Science
  { code: "500", name: "Science" },
  { code: "510", name: "Mathematics" },
  { code: "520", name: "Astronomy" },
  { code: "530", name: "Physics" },
  { code: "540", name: "Chemistry" },
  { code: "550", name: "Earth sciences & geology" },
  { code: "560", name: "Fossils & prehistoric life" },
  { code: "570", name: "Life sciences; biology" },
  { code: "580", name: "Plants (Botany)" },
  { code: "590", name: "Animals (Zoology)" },

  // 600 – Technology
  { code: "600", name: "Technology" },
  { code: "610", name: "Medicine & health" },
  { code: "620", name: "Engineering & allied operations" },
  { code: "630", name: "Agriculture" },
  { code: "640", name: "Home & family management" },
  { code: "650", name: "Management & public relations" },
  { code: "660", name: "Chemical engineering" },
  { code: "670", name: "Manufacturing" },
  { code: "680", name: "Manufacture for specific uses" },
  { code: "690", name: "Construction of buildings" },

  // 700 – Arts & recreation
  { code: "700", name: "Arts & recreation" },
  { code: "710", name: "Civic & landscape art" },
  { code: "720", name: "Architecture" },
  { code: "730", name: "Sculpture, ceramics & metalwork" },
  { code: "740", name: "Drawing & decorative arts" },
  { code: "750", name: "Painting" },
  { code: "760", name: "Graphic arts; printmaking & prints" },
  { code: "770", name: "Photography & computer art" },
  { code: "780", name: "Music" },
  { code: "790", name: "Sports, games & entertainment" },

  // 800 – Literature
  { code: "800", name: "Literature" },
  { code: "810", name: "American literature in English" },
  { code: "820", name: "English & Old English (Anglo-Saxon) literatures" },
  { code: "830", name: "German & related literatures" },
  { code: "840", name: "French & related literatures" },
  { code: "850", name: "Italian, Romanian & related literatures" },
  { code: "860", name: "Spanish & Portuguese literatures" },
  { code: "870", name: "Latin & Italic literatures" },
  { code: "880", name: "Classical Greek & Hellenic literatures" },
  { code: "890", name: "Other literatures" },

  // 900 – History & geography
  { code: "900", name: "History & geography" },
  { code: "910", name: "Geography & travel" },
  { code: "920", name: "Biography & genealogy" },
  { code: "930", name: "History of ancient world (to ca. 499)" },
  { code: "940", name: "History of Europe" },
  { code: "950", name: "History of Asia" },
  { code: "960", name: "History of Africa" },
  { code: "970", name: "History of North America" },
  { code: "980", name: "History of South America" },
  { code: "990", name: "History of other areas" },
];

function parentClassOf(code) {
  // e.g., "510" -> "500"
  return String(code).padStart(3, "0").replace(/\d\d$/, "00");
}

async function main() {
  const host = requireEnv("DB_HOST");
  const user = requireEnv("DB_USER");
  const password = requireEnv("DB_PASS");
  const database = requireEnv("DB_NAME");
  const port = process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306;

  const conn = await mysql.createConnection({
    host, port, user, password, database, multipleStatements: true, charset: "utf8mb4",
  });

  try {
    await conn.beginTransaction();

    // Ensure table exists (matches earlier DDL)
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS dewey_division (
        code VARCHAR(16) NOT NULL,
        parent_class_code VARCHAR(16) NOT NULL,
        name VARCHAR(255) NOT NULL,
        PRIMARY KEY (code),
        KEY idx_division_parent_class (parent_class_code),
        CONSTRAINT fk_division_class
          FOREIGN KEY (parent_class_code)
          REFERENCES dewey_class (code)
          ON UPDATE CASCADE
          ON DELETE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const upsertSQL = `
      INSERT INTO dewey_division (code, parent_class_code, name)
      VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE
        parent_class_code = VALUES(parent_class_code),
        name = VALUES(name)
    `;

    for (const { code, name } of DIVISIONS) {
      const c = String(code).padStart(3, "0");
      const parent = parentClassOf(c);
      await conn.execute(upsertSQL, [c, parent, name.trim()]);
    }

    await conn.commit();
    console.log(`Inserted/updated ${DIVISIONS.length} Dewey divisions into dewey_division.`);
  } catch (err) {
    await conn.rollback();
    console.error("Failed to populate dewey_division:", err.message);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
