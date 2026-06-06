// backend/routes/authorSubmissionsRoutes.js
import express from "express";
import path from "node:path";
import fs from "node:fs";
import multer from "multer";
import PDFDocument from "pdfkit";
import dotenv from "dotenv";
dotenv.config();

console.log("[AUTHOR SUBMISSIONS ROUTES] file loaded");

const DEBUG = process.env.DEBUG_API === "1";
console.log("DEBUG =", process.env.DEBUG_API);

const UPLOAD_ROOT = process.env.UPLOAD_ROOT
  ? path.resolve(process.env.UPLOAD_ROOT)
  : "/var/lib/alexandria-review/uploads";

function rel(p) {
  return path.relative(UPLOAD_ROOT, p).replace(/\\/g, "/");
}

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



export default function authorSubmissionsRouter(db, deps = {}) {
  const { sendMail } = deps;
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

router.get("/revisions/pending", async (req, res) => {
console.log("[REVISIONS] pending route entered");
  try {
    const wallet = String(req.query.wallet || "").trim();
// console.log("[REVISIONS] wallet =", wallet);
    if (!wallet) {
      return res.status(400).json({ ok: false, error: "missing_wallet" });
    }

    const authors = await q(
      `SELECT id, wallet, orcid_id
       FROM authors
       WHERE LOWER(wallet) = LOWER(?)
       LIMIT 1`,
      [wallet]
    );

console.log("[REVISIONS] authors found =", authors.length);

    if (!authors.length) {
      return res.status(404).json({ ok: false, error: "author_not_found" });
    }

    const author = authors[0];

    const rows = await q(
      `SELECT
         arc.id AS contract_id,
         arc.submission_id,
         arc.current_revision,
         arc.max_revisions,
         arc.turnaround_days,
         arc.review_due_at,
         s.paper_original_name,
         e.message AS revision_message,
         e.revision_number,
         e.created_at AS requested_at
       FROM author_reviewer_contracts arc
       JOIN submissions s ON s.id = arc.submission_id
       JOIN author_reviewer_contract_events e
         ON e.contract_id = arc.id
       WHERE arc.author_id = ?
         AND arc.contract_status = 'active'
         AND e.id = (
           SELECT e2.id
           FROM author_reviewer_contract_events e2
           WHERE e2.contract_id = arc.id
           ORDER BY e2.id DESC
           LIMIT 1
         )
         AND e.event_type = 'revision_requested'
       ORDER BY e.created_at DESC`,
      [author.id]
    );
console.log("[REVISIONS] pending rows =", rows.length);
    return res.json({
      ok: true,
      author_id: author.id,
      revisions: rows,
    });
  } catch (e) {
    console.error("GET /author/revisions/pending error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

router.post(  "/revisions/upload",  upload.fields([
    { name: "paper", maxCount: 1 },
    { name: "abstract", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const wallet = String(req.body.wallet || "").trim();
      const contractId = Number(req.body.contract_id || 0);

      const paper = req.files?.paper?.[0] || null;
      const abs = req.files?.abstract?.[0] || null;

      if (!wallet) {
        return res.status(400).json({ ok: false, error: "missing_wallet" });
      }

      if (!Number.isInteger(contractId) || contractId <= 0) {
        return res.status(400).json({ ok: false, error: "invalid_contract_id" });
      }

      if (!paper && !abs) {
        return res.status(400).json({
          ok: false,
          error: "revision_requires_paper_or_abstract",
        });
      }

      if (paper && paper.mimetype !== "application/pdf") {
        return res.status(400).json({ ok: false, error: "paper_must_be_pdf" });
      }

      if (abs && abs.mimetype !== "application/pdf") {
        return res.status(400).json({ ok: false, error: "abstract_must_be_pdf" });
      }

      const authors = await q(
        `SELECT id, wallet, orcid_id
         FROM authors
         WHERE LOWER(wallet) = LOWER(?)
         LIMIT 1`,
        [wallet]
      );


      if (!authors.length) {
        return res.status(404).json({ ok: false, error: "author_not_found" });
      }

      const author = authors[0];

      const rows = await q(
        `SELECT
           arc.id AS contract_id,
           arc.author_id,
           arc.reviewer_id,
           arc.submission_id,
           arc.current_revision,
           arc.turnaround_days,
           arc.reviewer_submission_token,
           arc.reviewer_abstract_token,
           s.paper_storage_path,
           s.abstract_storage_path,
           s.paper_original_name,
           r.email AS reviewer_email,
           r.nickname AS reviewer_nickname
        FROM author_reviewer_contracts arc
        JOIN submissions s
          ON s.id = arc.submission_id
       JOIN reviewers r
         ON r.id = arc.reviewer_id
       WHERE arc.id = ?
         AND arc.author_id = ?
         AND arc.contract_status = 'active'
       LIMIT 1`,
        [contractId, author.id]
      );

      if (!rows.length) {
        return res.status(403).json({
          ok: false,
          error: "active_contract_not_found_for_author",
        });
      }

      const c = rows[0];

      const latestEvents = await q(
        `SELECT id, event_type, revision_number
         FROM author_reviewer_contract_events
         WHERE contract_id = ?
         ORDER BY id DESC
         LIMIT 1`,
        [contractId]
      );

      if (
        !latestEvents.length ||
        latestEvents[0].event_type !== "revision_requested"
      ) {
        return res.status(409).json({
          ok: false,
          error: "no_pending_revision_request",
        });
      }

      const revisionNumber = Number(latestEvents[0].revision_number || c.current_revision || 0);

      const authorDir = path.join(UPLOAD_ROOT, "authors", String(author.id));

      const subDir = path.join(authorDir, "submission");
      ensureDir(subDir);

      const updates = [];
      const params = [];

      if (paper) {
        const paperPath = path.join(subDir, "submission.pdf");
        fs.writeFileSync(paperPath, paper.buffer);

        updates.push(
          "paper_storage_path = ?",
          "paper_original_name = ?",
          "paper_mime = ?",
          "paper_size_bytes = ?"
        );

        params.push(
          rel(paperPath),
          paper.originalname,
          paper.mimetype,
          paper.size
        );
      }

      if (abs) {
        const abstractPath = path.join(subDir, "abstract.pdf");
        fs.writeFileSync(abstractPath, abs.buffer);

        updates.push(
          "abstract_storage_path = ?",
          "abstract_original_name = ?",
          "abstract_mime = ?",
          "abstract_size_bytes = ?"
        );

        params.push(
          rel(abstractPath),
          abs.originalname,
          abs.mimetype,
          abs.size
        );
      }

      updates.push("updated_at = NOW()");
      params.push(c.submission_id);

      await q(
        `UPDATE submissions
         SET ${updates.join(", ")}
         WHERE id = ?`,
        params
      );

      await q(
        `INSERT INTO author_reviewer_contract_events
           (
             contract_id,
             actor_role,
             event_type,
             revision_number,
             message
           )
         VALUES (?, 'author', 'revision_uploaded', ?, ?)`,
        [
          contractId,
          revisionNumber,
          "Author uploaded revised file(s).",
        ]
      );



      await q(
        `UPDATE author_reviewer_contracts
         SET review_due_at = DATE_ADD(NOW(), INTERVAL turnaround_days DAY),
             updated_at = NOW()
         WHERE id = ?`,
        [contractId]
      );

if (typeof sendMail === "function" && c.reviewer_email) {
  const apiBase = process.env.API_BASE || "https://ar-api.alexandriareview.org";

  const submissionUrl =
    `${apiBase}/api/proposals/author-reviewer/reviewer/submission?token=${c.reviewer_submission_token}`;

  const abstractUrl =
    `${apiBase}/api/proposals/author-reviewer/reviewer/contract-abstract?token=${c.reviewer_abstract_token}`;

  const dueRows = await q(
    `SELECT review_due_at
     FROM author_reviewer_contracts
     WHERE id = ?
     LIMIT 1`,
    [contractId]
  );

  const reviewDueAt = dueRows[0]?.review_due_at || null;

  await sendMail(
    c.reviewer_email,
    `Alexandria Review – Revision ${revisionNumber} uploaded for Contract #${contractId}`,
    [
      `The Author has uploaded revised file(s) for Contract #${contractId}.`,
      "",
      `Submission: ${c.paper_original_name || "N/A"}`,
      `Revision Number: ${revisionNumber}`,
      reviewDueAt ? `Reviewer response due: ${reviewDueAt}` : "",
      "",
      "Download Links",
      "",
      "Abstract:",
      abstractUrl,
      "",
      "Submission:",
      submissionUrl,
      "",
      "Please review the revised file(s). You may request another revision if revisions remain, or proceed to the final review when ready.",
      "",
      "No response is required to this email.",
      "",
      "Sincerely,",
      "Alexandria Review",
    ].filter(Boolean).join("\n")
  );
}

      return res.json({
        ok: true,
        contract_id: contractId,
        revision_number: revisionNumber,
        uploaded_paper: !!paper,
        uploaded_abstract: !!abs,
      });
    } catch (e) {
      console.error("POST /author/revisions/upload error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  }
);

  return router;
}
