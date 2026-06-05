// backend/routes/authorSubmissionsRoutes.js
import express from "express";
import path from "node:path";
import fs from "node:fs";
import multer from "multer";
import PDFDocument from "pdfkit";

const UPLOAD_ROOT = process.env.UPLOAD_ROOT
  ? path.resolve(process.env.UPLOAD_ROOT)
  : "/var/lib/alexandria-review/uploads";

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function isPdf(m) {
  return m === "application/pdf";
}

function writeSimplePdf(filePath, title, bodyText) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 72 });
    const stream = fs.createWriteStream(filePath);

    stream.on("finish", resolve);
    stream.on("error", reject);

    doc.pipe(stream);

    doc.fontSize(18).text(title, { align: "center" });
    doc.moveDown(2);

    doc.fontSize(12).text(bodyText || "", {
      align: "left",
      lineGap: 4,
    });

    doc.end();
  });
}

export default function authorSubmissionsRouter(db) {
  const router = express.Router();

  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 }, // per file
  });

  router.post(
    "/upload",
    upload.fields([
      { name: "paper", maxCount: 1 },
      { name: "abstract", maxCount: 1 },
    ]),
    async (req, res) => {
      try {
        console.log("[UPLOAD] step 1: start handler");
        console.log("[UPLOAD] content-type:", req.headers["content-type"]);
        console.log("[UPLOAD] body keys:", Object.keys(req.body || {}));
        console.log("[UPLOAD] files keys:", Object.keys(req.files || {}));

        const wallet = String(req.body.wallet || "").toLowerCase().trim();
        const orcid_id = String(req.body.orcid_id || "").trim();
        const class_code = String(req.body.class_code || "").trim();
        const division_code = String(req.body.division_code || "").trim();
        const section_code = String(req.body.section_code || "").trim() || null;
        const title = String(req.body.title || "").trim();
        const author_names = String(req.body.author_names || "").trim();

        if (!wallet || !orcid_id) {
          return res
            .status(400)
            .json({ ok: false, error: "missing_wallet_or_orcid" });
        }
        if (!class_code || !division_code) {
          return res.status(400).json({ ok: false, error: "missing_category" });
        }

        const paper = req.files?.paper?.[0] || null;
        const abs = req.files?.abstract?.[0] || null;

        if (!paper || !abs) {
          return res
            .status(400)
            .json({ ok: false, error: "paper_and_abstract_required" });
        }
        if (!isPdf(paper.mimetype)) {
          return res.status(400).json({ ok: false, error: "paper_must_be_pdf" });
        }
        if (!isPdf(abs.mimetype)) {
          return res
            .status(400)
            .json({ ok: false, error: "abstract_must_be_pdf" });
        }

        console.log("[UPLOAD] step 2: validated files");

        // tighter limits
        const MAX_PAPER = 25 * 1024 * 1024;
        const MAX_ABSTRACT = 5 * 1024 * 1024;
        if (paper.size > MAX_PAPER) {
          return res.status(413).json({ ok: false, error: "paper_too_large" });
        }
        if (abs.size > MAX_ABSTRACT) {
          return res
            .status(413)
            .json({ ok: false, error: "abstract_too_large" });
        }

        console.log("[UPLOAD] step 3: author lookup");
        const arows = await q(
          `SELECT id, orcid_id, wallet FROM authors WHERE wallet = ? LIMIT 1`,
          [wallet]
        );
        if (!arows.length) {
          return res.status(404).json({ ok: false, error: "author_not_found" });
        }
        const author = arows[0];
        if (String(author.orcid_id) !== orcid_id) {
          return res.status(409).json({ ok: false, error: "orcid_mismatch" });
        }

        // One submission per author for now
        const existing = await q(
          `SELECT id FROM submissions WHERE author_id = ? LIMIT 1`,
          [author.id]
        );
       if (existing.length) {
         return res.status(409).json({
           ok: false,
           error: "submission_already_exists",
         });
        }

        console.log("[UPLOAD] step 4: insert submission row");
        const ins = await q(
          `INSERT INTO submissions
           (author_id, class_code, division_code, section_code,
            paper_storage_path, paper_original_name, paper_mime, paper_size_bytes,
            status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'uploaded')`,
          [
            author.id,
            class_code,
            division_code,
            section_code,
            "PENDING",
            paper.originalname,
            paper.mimetype,
            paper.size,
          ]
        );

        const submissionId = ins.insertId;

        console.log("[UPLOAD] step 5: writing files to disk");
        const authorDir = path.join(UPLOAD_ROOT, "authors", String(author.id));
        const subDir = path.join(authorDir, "submission");
        ensureDir(subDir);

        const paperPath = path.join(subDir, "submission.pdf");
        const abstractPath = path.join(subDir, "abstract.pdf");
        const titlePath = path.join(subDir, "title.pdf");
        const namesPath = path.join(subDir, "names.pdf");

        fs.writeFileSync(paperPath, paper.buffer);
        fs.writeFileSync(abstractPath, abs.buffer);
        await writeSimplePdf(titlePath, "Submission Title", title);
        await writeSimplePdf(namesPath, "Author Names and Affiliations", author_names);


        // store relative paths (relative to UPLOAD_ROOT) so moves are possible later
        const rel = (p) => path.relative(UPLOAD_ROOT, p);

        const titleStats = fs.statSync(titlePath);
        const namesStats = fs.statSync(namesPath);

        await q(
          `UPDATE submissions
           SET paper_storage_path = ?,
               abstract_storage_path = ?,
               abstract_original_name = ?,
               abstract_mime = ?,
               abstract_size_bytes = ?,
               title_storage_path = ?,
               title_original_name = ?,
               title_mime = ?,
               title_size_bytes = ?,
               names_storage_path = ?,
               names_original_name = ?,
               names_mime = ?,
               names_size_bytes = ?
           WHERE id = ?`,
          [
            rel(paperPath),
            rel(abstractPath),
            abs.originalname,
            abs.mimetype,
            abs.size,

            rel(titlePath),
            "title.pdf",
            "application/pdf",
            titleStats.size,

            rel(namesPath),
            "names.pdf",
            "application/pdf",
            namesStats.size,

            submissionId,
          ]
        );

        console.log("[UPLOAD] step 6: finished, sending response");
        return res.json({
          ok: true,
          submission_id: submissionId,
        });
      } catch (err) {
        console.error("[author/submissions/upload] error", err);
        return res.status(500).json({ ok: false, error: "server_error" });
      }
    }
  );

  return router;
}
