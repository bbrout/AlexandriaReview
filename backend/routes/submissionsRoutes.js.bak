// backend/routes/submissions.js
const express = require("express");
const router = express.Router();
const sqlite3 = require("sqlite3").verbose();
const path = require("path");
const fs = require("fs");


const dbPath = path.join(__dirname, "../alexandria.db");
console.log("📂 Submissions DB path is:", dbPath);  // <-- This is key

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error("❌ Submissions alexandria.db connection failed:", err.message);
  } else {
    console.log("✅ Connected to the submissions alexandria.db");
  }
});

const uploadsDir = path.join(__dirname, "../uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir);
}

// For file + metadata upload only (no smart contract yet)
router.post("/upload-paper", (req, res) => {
  const { author_wallet, title, abstract } = req.body;
  const file = req.files?.file;

  if (!author_wallet || !title || !abstract || !file) {
    return res.status(400).json({ error: "Missing required fields." });
  }

  const filename = Date.now() + "_" + file.name;
  const filepath = path.join("uploads", filename);
  const fullPath = path.join(__dirname, "../", filepath);

  file.mv(fullPath, (err) => {
    if (err) {
      console.error("File upload error:", err);
      return res.status(500).json({ error: "File upload failed." });
    }

    db.run(
      `INSERT INTO uploads (author_wallet, title, abstract, filename, filepath)
       VALUES (?, ?, ?, ?, ?)`,
      [author_wallet, title, abstract, file.name, filepath],
      function (err) {
        if (err) {
          console.error("DB insert error:", err.message);
          return res.status(500).json({ error: "Database insert failed." });
        }

        res.status(200).json({ message: "Upload successful.", upload_id: this.lastID });
      }
    );
  });
});
// PUT /api/submit-paper/:wallet
router.put("/submit-paper/:wallet", async (req, res) => {
  const { wallet } = req.params;

  try {
    const result = await new Promise((resolve, reject) => {
      db.run(
        `
        UPDATE submissions
        SET status = 'submitted',
            submitted_at = CURRENT_TIMESTAMP,
            last_updated = CURRENT_TIMESTAMP
        WHERE author_wallet = ?
        `,
        [wallet.toLowerCase()],
        function (err) {
          if (err) reject(err);
          else resolve({ changes: this.changes });
        }
      );
    });

    if (result.changes === 0) {
      return res.status(404).json({ error: "No submission found for wallet." });
    }

    res.json({ success: true, message: "Paper submitted." });
  } catch (err) {
    console.error("Error submitting paper:", err.message);
    res.status(500).json({ error: "Database error" });
  }
});
// PUT /api/start-review/:wallet
router.put("/start-review/:wallet", async (req, res) => {
  const { wallet } = req.params;

  try {
    const result = await new Promise((resolve, reject) => {
      db.run(
        `
        UPDATE submissions
        SET status = 'under review',
            reviewing_at = CURRENT_TIMESTAMP,
            last_updated = CURRENT_TIMESTAMP
        WHERE author_wallet = ?
        `,
        [wallet.toLowerCase()],
        function (err) {
          if (err) reject(err);
          else resolve({ changes: this.changes });
        }
      );
    });

    if (result.changes === 0) {
      return res.status(404).json({ error: "No submission found for wallet." });
    }

    res.json({ success: true, message: "Paper marked as under review." });
  } catch (err) {
    console.error("Error updating to under review:", err.message);
    res.status(500).json({ error: "Database error" });
  }
});
// PUT /api/mark-reviewed/:wallet
router.put("/mark-reviewed/:wallet", async (req, res) => {
  const { wallet } = req.params;

  try {
    const result = await new Promise((resolve, reject) => {
      db.run(
        `
        UPDATE submissions
        SET status = 'reviewed',
            reviewed_at = CURRENT_TIMESTAMP,
            last_updated = CURRENT_TIMESTAMP
        WHERE author_wallet = ?
        `,
        [wallet.toLowerCase()],
        function (err) {
          if (err) reject(err);
          else resolve({ changes: this.changes });
        }
      );
    });

    if (result.changes === 0) {
      return res.status(404).json({ error: "No submission found for wallet." });
    }

    res.json({ success: true, message: "Paper marked as reviewed." });
  } catch (err) {
    console.error("Error updating to reviewed:", err.message);
    res.status(500).json({ error: "Database error" });
  }
});

module.exports = router;
