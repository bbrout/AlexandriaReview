import express from "express";
import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { PDFDocument as PdfLibDocument } from "pdf-lib";
import { execFileSync } from "node:child_process";

export default function reviewerReviewRoutes(db, deps = {}) {
  const { sendMail, BASE_URL } = deps;
  const router = express.Router();

  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );

function normalizeParagraphs(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n\s*\n+/g, "<<<PARA>>>")
    .replace(/\n/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/<<<PARA>>>/g, "\n\n")
    .trim();
}

function stripKnownHeading(text, heading) {
  const lines = cleanPdfText(text).split("\n");
  if (lines[0]?.trim().toLowerCase() === heading.toLowerCase()) {
    return lines.slice(1).join("\n").trim();
  }
  return lines.join("\n").trim();
}

function pdfToText(pdfPath) {
  return execFileSync("pdftotext", [pdfPath, "-"], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 5,
  });
}

function cleanPdfText(s) {
  return String(s || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00d0/g, "")
    .replace(/[^\S\n]+$/gm, "")
    .trim();
}

function stripKnownHeading(text, heading) {
  const lines = cleanPdfText(text).split("\n");
  if (lines[0]?.trim().toLowerCase() === heading.toLowerCase()) {
    return lines.slice(1).join("\n").trim();
  }
  return lines.join("\n").trim();
}

function writeFrontMatterPdf(filePath, { title, names, abstract }) {
  return new Promise((resolve, reject) => {
    ensureDir(path.dirname(filePath));

    const doc = new PDFDocument({ margin: 72 });
    const stream = fs.createWriteStream(filePath);

    stream.on("finish", resolve);
    stream.on("error", reject);

    doc.pipe(stream);

    doc.font("Helvetica-Bold")
      .fontSize(26)
      .text(title, {
        align: "center",
        lineGap: 4,
      });

    doc.moveDown(1.25);

    doc.font("Helvetica")
      .fontSize(16)
      .text(names, {
        align: "center",
        lineGap: 4,
      });

    doc.moveDown(0.5);

    doc.font("Helvetica-Bold")
      .fontSize(12)
      .text("Abstract", {
        align: "left",
      });

    doc.moveDown(0.5);

    doc.font("Helvetica")
      .fontSize(11)
      .text(abstract, {
        align: "left",
        lineGap: 3,
      });

    doc.end();
  });
}

  async function findReviewerByWallet(wallet) {
    const rows = await q(
      `SELECT id, nickname, wallet_address, orcid_id, email, email_verified
       FROM reviewers
       WHERE LOWER(wallet_address) = LOWER(?)
       LIMIT 1`,
      [wallet]
    );
    return rows[0] || null;
  }

  async function getActiveReviewerContracts(reviewerId) {
    return await q(
      `SELECT
         arc.id AS contract_id,
         arc.submission_id,
         arc.selected_journal_id,
         arc.agreed_eth,
         arc.turnaround_days,
         arc.max_revisions,
         arc.current_revision,
         arc.review_due_at,
         s.paper_original_name,
         j.name AS journal_name
       FROM author_reviewer_contracts arc
       JOIN submissions s ON s.id = arc.submission_id
       LEFT JOIN journals j ON j.id = arc.selected_journal_id
       WHERE arc.reviewer_id = ?
         AND arc.contract_status = 'active'
       ORDER BY arc.created_at DESC`,
      [reviewerId]
    );
  }

const UPLOAD_ROOT = process.env.UPLOAD_ROOT
  ? path.resolve(process.env.UPLOAD_ROOT)
  : "/var/lib/alexandria-review/uploads";

function absUploadPath(relPath) {
  return path.resolve(UPLOAD_ROOT, relPath);
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function writeReviewPdf(filePath, { contractId, reviewerNickname, decision, reviewText }) {
  return new Promise((resolve, reject) => {
    ensureDir(path.dirname(filePath));

    const doc = new PDFDocument({ margin: 72 });
    const stream = fs.createWriteStream(filePath);

    stream.on("finish", resolve);
    stream.on("error", reject);

    doc.pipe(stream);

    doc.fontSize(18).text("Alexandria Review Referee Report", { align: "center" });
    doc.moveDown();

    doc.fontSize(11).text(`Contract: #${contractId}`);
    doc.text(`Reviewer: ${reviewerNickname || "N/A"}`);
    doc.text(`Decision: ${decision}`);
    doc.text(`Date: ${new Date().toISOString()}`);
    doc.moveDown();

    doc.fontSize(12).text(reviewText || "", {
      align: "left",
      lineGap: 4,
    });

    doc.moveDown(2);
    doc.fontSize(11).text(`Signed: ${reviewerNickname || "Reviewer"}`);

    doc.end();

  });
}

async function mergePdfs(inputPaths, outputPath) {
  ensureDir(path.dirname(outputPath));

  const outPdf = await PdfLibDocument.create();

  for (const inputPath of inputPaths) {
    if (!fs.existsSync(inputPath)) {
      throw new Error(`missing_pdf:${inputPath}`);
    }

    const bytes = fs.readFileSync(inputPath);
    const srcPdf = await PdfLibDocument.load(bytes);
    const pages = await outPdf.copyPages(srcPdf, srcPdf.getPageIndices());

    for (const page of pages) {
      outPdf.addPage(page);
    }
  }

  const mergedBytes = await outPdf.save();
  fs.writeFileSync(outputPath, mergedBytes);
}



  // GET /api/reviewer/reviews/active?wallet=0x...
  router.get("/reviewer/reviews/active", async (req, res) => {
    try {
      const wallet = String(req.query.wallet || "").trim().toLowerCase();

      if (!wallet) {
        return res.status(400).json({ ok: false, error: "missing_wallet" });
      }

      const reviewer = await findReviewerByWallet(wallet);

      if (!reviewer) {
        return res.status(404).json({ ok: false, error: "reviewer_not_found" });
      }

      if (!reviewer.email_verified) {
        return res.status(403).json({ ok: false, error: "email_not_verified" });
      }

      const contracts = await getActiveReviewerContracts(reviewer.id);

      if (!contracts.length) {
        return res.status(403).json({
          ok: false,
          error: "no_active_review_contract",
          reviewer,
          contracts: [],
        });
      }

      return res.json({
        ok: true,
        reviewer,
        contracts,
      });
    } catch (e) {
      console.error("GET /reviewer/reviews/active error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // POST /api/reviewer/reviews/:contractId/request-revision
  router.post("/reviewer/reviews/:contractId/request-revision", async (req, res) => {
    try {
      const contractId = Number(req.params.contractId);
      const wallet = String(req.body.wallet || "").trim().toLowerCase();
      const message = String(req.body.message || "").trim();

      if (!Number.isInteger(contractId) || contractId <= 0) {
        return res.status(400).json({ ok: false, error: "invalid_contract_id" });
      }

      if (!wallet) {
        return res.status(400).json({ ok: false, error: "missing_wallet" });
      }

      if (!message) {
        return res.status(400).json({ ok: false, error: "missing_revision_message" });
      }

      const reviewer = await findReviewerByWallet(wallet);

      if (!reviewer) {
        return res.status(404).json({ ok: false, error: "reviewer_not_found" });
      }

      const rows = await q(
        `SELECT
           arc.id,
           arc.author_id,
           arc.reviewer_id,
           arc.submission_id,
           arc.current_revision,
           arc.max_revisions,
           arc.turnaround_days,
           arc.contract_status,
           a.author_email,
           s.paper_original_name
         FROM author_reviewer_contracts arc
         JOIN authors a ON a.id = arc.author_id
         JOIN submissions s ON s.id = arc.submission_id
         WHERE arc.id = ?
           AND arc.reviewer_id = ?
           AND arc.contract_status = 'active'
         LIMIT 1`,
        [contractId, reviewer.id]
      );

      if (!rows.length) {
        return res.status(403).json({
          ok: false,
          error: "active_contract_not_found_for_reviewer",
        });
      }

      const c = rows[0];

      const currentRevision = Number(c.current_revision || 0);
      const maxRevisions = Number(c.max_revisions || 0);

      if (currentRevision >= maxRevisions) {
        return res.status(400).json({
          ok: false,
          error: "maximum_revisions_reached",
          current_revision: currentRevision,
          max_revisions: maxRevisions,
        });
      }

      const nextRevision = currentRevision + 1;

      await q(
        `INSERT INTO author_reviewer_contract_events
           (
             contract_id,
             actor_role,
             event_type,
             revision_number,
             message
           )
         VALUES (?, 'reviewer', 'revision_requested', ?, ?)`,
        [contractId, nextRevision, message]
      );

      await q(
        `UPDATE author_reviewer_contracts
         SET current_revision = ?,
             review_due_at = NULL,
             updated_at = NOW()
         WHERE id = ?`,
        [nextRevision, contractId]
      );

      if (typeof sendMail === "function" && c.author_email) {
        await sendMail(
          c.author_email,
          `Alexandria Review – Revision requested for Contract #${contractId}`,
          [
            `The reviewer has requested revisions for Contract #${contractId}.`,
            "",
            `Submission: ${c.paper_original_name || "N/A"}`,
            `Revision Number: ${nextRevision}`,
            "",
            "Reviewer instructions:",
            "",
            message,
            "",
            "Please revise the submission and upload the revised files through Alexandria Review.",
            "",
            "Do not reply to this email. The reviewer will not receive direct email replies.",
            "",
            "Sincerely,",
            "Alexandria Review",
          ].join("\n")
        );
      }

      return res.json({
        ok: true,
        contract_id: contractId,
        revision_number: nextRevision,
      });
    } catch (e) {
      console.error("POST /reviewer/reviews/:contractId/request-revision error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

router.get("/reviewer/reviews/:contractId/final-review/context", async (req, res) => {
  try {
    const contractId = Number(req.params.contractId || 0);
    const wallet = String(req.query.wallet || "").trim();

    if (!contractId) {
      return res.status(400).json({ ok: false, error: "invalid_contract_id" });
    }

    if (!wallet) {
      return res.status(400).json({ ok: false, error: "missing_wallet" });
    }

    const rows = await q(
      `SELECT
         arc.id AS contract_id,
         arc.author_id,
         arc.reviewer_id,
         arc.submission_id,
         arc.selected_journal_id,
         arc.agreed_eth,
         arc.turnaround_days,
         arc.max_revisions,
         arc.current_revision,
         arc.contract_status,
         arc.review_due_at,

         r.nickname AS reviewer_nickname,
         r.email AS reviewer_email,
         r.wallet_address AS reviewer_wallet,

         s.paper_original_name,
         s.paper_storage_path,
         s.abstract_storage_path,
         s.title_storage_path,
         s.names_storage_path,

         j.id AS journal_id,
         j.name AS journal_name,
         j.slug AS journal_slug,
         j.contact_email AS journal_contact_email,
         j.ojs_base_url,
         j.ojs_enabled,
         j.ojs_section_default_id,
         j.ojs_section_unacceptable_id,
         j.ojs_publish_mode
       FROM author_reviewer_contracts arc
       JOIN reviewers r
         ON r.id = arc.reviewer_id
       JOIN submissions s
         ON s.id = arc.submission_id
       LEFT JOIN journals j
         ON j.id = arc.selected_journal_id
       WHERE arc.id = ?
         AND LOWER(r.wallet_address) = LOWER(?)
         AND arc.contract_status = 'active'
       LIMIT 1`,
      [contractId, wallet]
    );

    if (!rows.length) {
      return res.status(404).json({
        ok: false,
        error: "active_contract_not_found_for_reviewer",
      });
    }

    const c = rows[0];

    const events = await q(
      `SELECT
         id,
         actor_role,
         event_type,
         revision_number,
         message,
         created_at
       FROM author_reviewer_contract_events
       WHERE contract_id = ?
       ORDER BY id ASC`,
      [contractId]
    );

    return res.json({
      ok: true,
      contract: c,
      events,
      warning: [
        "This is the final review.",
        "Once submitted, it cannot be revised or withdrawn through Alexandria Review.",
        "Your review will be permanently attached to the submission package.",
        "The package will be forwarded to the selected journal.",
        "Your reviewer nickname will be associated with the published review."
      ]
    });
  } catch (e) {
    console.error("[reviewer/final-review/context] error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

router.post("/reviewer/reviews/:contractId/final-review", async (req, res) => {
  try {

    const wallet = String(req.body.wallet || "").trim();
    const decision = String(req.body.decision || "").trim().toLowerCase();
    const reviewText = String(req.body.review_text || "").trim();

    if (!contractId) {
      return res.status(400).json({ ok: false, error: "invalid_contract_id" });
    }

    if (!wallet) {
      return res.status(400).json({ ok: false, error: "missing_wallet" });
    }

    if (!["acceptable", "unacceptable"].includes(decision)) {
      return res.status(400).json({ ok: false, error: "invalid_decision" });
    }

    if (!reviewText) {
      return res.status(400).json({ ok: false, error: "missing_review_text" });
    }

    const rows = await q(
      `SELECT
         arc.id AS contract_id,
         arc.author_id,
         arc.reviewer_id,
         arc.submission_id,
         arc.selected_journal_id,
         arc.contract_status,
         arc.current_revision,
         arc.max_revisions,
         arc.agreed_eth,

         r.nickname AS reviewer_nickname,
         r.email AS reviewer_email,
         r.wallet_address AS reviewer_wallet,

         s.title_storage_path,
         s.names_storage_path,
         s.abstract_storage_path,
         s.paper_storage_path,
         s.paper_original_name,

         j.name AS journal_name,
         j.slug AS journal_slug,
         j.ojs_base_url,
         j.ojs_enabled,
         j.ojs_section_default_id,
         j.ojs_section_unacceptable_id
       FROM author_reviewer_contracts arc
       JOIN reviewers r
         ON r.id = arc.reviewer_id
       JOIN submissions s
         ON s.id = arc.submission_id
       LEFT JOIN journals j
         ON j.id = arc.selected_journal_id
       WHERE arc.id = ?
         AND LOWER(r.wallet_address) = LOWER(?)
         AND arc.contract_status = 'active'
       LIMIT 1`,
      [contractId, wallet]
    );

    if (!rows.length) {
      return res.status(404).json({
        ok: false,
        error: "active_contract_not_found_for_reviewer",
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
      latestEvents.length &&
      latestEvents[0].event_type === "final_review_uploaded"
    ) {
      return res.status(409).json({
        ok: false,
        error: "final_review_already_uploaded",
      });
    }

    const submissionDir = path.dirname(absUploadPath(c.paper_storage_path));

    ensureDir(submissionDir);

    const reviewPdfPath = path.join(submissionDir, "review.pdf");
    const finalPackagePath = path.join(submissionDir, "final-package.pdf");

    await writeReviewPdf(reviewPdfPath, {
      contractId,
      reviewerNickname: c.reviewer_nickname,
      decision,
      reviewText,
    });

    const titlePath = absUploadPath(c.title_storage_path);
    const namesPath = absUploadPath(c.names_storage_path);
    const abstractPath = absUploadPath(c.abstract_storage_path);
    const submissionPath = absUploadPath(c.paper_storage_path);

const frontMatterPath = path.join(submissionDir, "front-matter.pdf");

const titleText = stripKnownHeading(
  pdfToText(absUploadPath(c.title_storage_path)),
  "Submission Title"
);

const namesText = stripKnownHeading(
  pdfToText(absUploadPath(c.names_storage_path)),
  "Author Names and Affiliations"
);

const abstractText = normalizeParagraphs(
  stripKnownHeading(
    pdfToText(absUploadPath(c.abstract_storage_path)),
    "Abstract"
  )
);

await writeFrontMatterPdf(frontMatterPath, {
  title: titleText,
  names: namesText,
  abstract: abstractText,
});

await mergePdfs(
  [
    frontMatterPath,
    submissionPath,
    reviewPdfPath,
  ],
  finalPackagePath
);

    const reviewStats = fs.statSync(reviewPdfPath);
    const packageStats = fs.statSync(finalPackagePath);

    await q(
      `INSERT INTO author_reviewer_contract_events
         (
           contract_id,
           actor_role,
           event_type,
           revision_number,
           message,
           file_storage_path,
           file_original_name,
           file_mime,
           file_size_bytes
         )
       VALUES (?, 'reviewer', 'final_review_uploaded', ?, ?, ?, ?, ?, ?)`,
      [
        contractId,
        c.current_revision || 0,
        `Final review uploaded. Decision: ${decision}.`,
        path.relative(UPLOAD_ROOT, reviewPdfPath).replace(/\\/g, "/"),
        "review.pdf",
        "application/pdf",
        reviewStats.size,
      ]
    );

    await q(
      `UPDATE author_reviewer_contracts
       SET review_outcome = ?,
           updated_at = NOW()
       WHERE id = ?`,
      [decision, contractId]
    );

    return res.json({
      ok: true,
      contract_id: contractId,
      decision,
      review_pdf: {
        path: path.relative(UPLOAD_ROOT, reviewPdfPath).replace(/\\/g, "/"),
        size_bytes: reviewStats.size,
      },
      final_package_pdf: {
        path: path.relative(UPLOAD_ROOT, finalPackagePath).replace(/\\/g, "/"),
        size_bytes: packageStats.size,
      },
      ojs: {
        enabled: !!c.ojs_enabled,
        journal_name: c.journal_name,
        ojs_base_url: c.ojs_base_url,
        target_section_id:
          decision === "acceptable"
            ? c.ojs_section_default_id
            : c.ojs_section_unacceptable_id,
      },
    });
  } catch (e) {
    console.error("[reviewer/final-review POST] error:", e);
    return res.status(500).json({
      ok: false,
      error: "server_error",
      detail: process.env.DEBUG_API === "1" ? String(e?.message || e) : undefined,
    });
  }
});

router.get("/reviewer/reviews/:contractId/test-ojs", async (req, res) => {
  try {
    const contractId = Number(req.params.contractId || 0);
    const wallet = String(req.query.wallet || "").trim();

    if (!contractId) {
      return res.status(400).json({ ok: false, error: "invalid_contract_id" });
    }

    if (!wallet) {
      return res.status(400).json({ ok: false, error: "missing_wallet" });
    }

    const rows = await q(
      `SELECT
         arc.id AS contract_id,
         arc.selected_journal_id,
         r.wallet_address AS reviewer_wallet,
         j.id AS journal_id,
         j.name AS journal_name,
         j.ojs_base_url,
         j.ojs_api_token,
         j.ojs_auth_method,
         j.ojs_section_default_id,
         j.ojs_section_unacceptable_id,
         j.ojs_enabled
       FROM author_reviewer_contracts arc
       JOIN reviewers r
         ON r.id = arc.reviewer_id
       JOIN journals j
         ON j.id = arc.selected_journal_id
       WHERE arc.id = ?
         AND LOWER(r.wallet_address) = LOWER(?)
       LIMIT 1`,
      [contractId, wallet]
    );

    if (!rows.length) {
      return res.status(404).json({
        ok: false,
        error: "contract_or_journal_not_found",
      });
    }

    const c = rows[0];

    if (!c.ojs_enabled) {
      return res.status(409).json({
        ok: false,
        error: "ojs_not_enabled_for_journal",
      });
    }

    if (!c.ojs_base_url || !c.ojs_api_token) {
      return res.status(409).json({
        ok: false,
        error: "missing_ojs_config",
      });
    }

    const base = String(c.ojs_base_url).replace(/\/+$/, "");
    const token = c.ojs_api_token;

    const endpoints = [
      `${base}/api/v1/contexts`,
      `${base}/api/v1/submissions`,
      `${base}/api/v1/sections`,
    ];

    const results = [];

    for (const url of endpoints) {
      try {
        const resp = await fetch(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
        });

        const text = await resp.text();

        let json = null;
        try {
          json = JSON.parse(text);
        } catch (_) {}

        results.push({
          url,
          status: resp.status,
          ok: resp.ok,
          content_type: resp.headers.get("content-type"),
          json,
          text_preview: json ? null : text.slice(0, 500),
        });
      } catch (e) {
        results.push({
          url,
          ok: false,
          error: String(e?.message || e),
        });
      }
    }

    return res.json({
      ok: true,
      contract_id: c.contract_id,
      journal: {
        id: c.journal_id,
        name: c.journal_name,
        ojs_base_url: c.ojs_base_url,
        auth_method: c.ojs_auth_method,
        section_default_id: c.ojs_section_default_id,
        section_unacceptable_id: c.ojs_section_unacceptable_id,
      },
      results,
    });
  } catch (e) {
    console.error("[reviewer/test-ojs] error:", e);
    return res.status(500).json({
      ok: false,
      error: "server_error",
      detail: process.env.DEBUG_API === "1" ? String(e?.message || e) : undefined,
    });
  }
});

router.post("/reviewer/reviews/:contractId/ojs-create-test", async (req, res) => {
  try {

    const contractId = Number(req.params.contractId);
    const traceId = `ojs-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const steps = [];

    console.log(`[${traceId}] starting OJS publish test`, { contractId });

    const rows = await q(
      `SELECT
         arc.id,
         j.ojs_base_url,
         j.ojs_api_token,
         j.ojs_section_default_id
       FROM author_reviewer_contracts arc
       JOIN journals j
         ON j.id = arc.selected_journal_id
       WHERE arc.id = ?
       LIMIT 1`,
      [contractId]
    );

    if (!rows.length) {
      return res.status(404).json({
        ok: false,
        error: "contract_not_found",
      });
    }

    const c = rows[0];

const resp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sectionId: c.ojs_section_default_id,
      locale: "en",
      title: {
        en: "Alexandria API Test Submission"
      },
      abstract: {
        en: "Temporary API test submission."
      }
    }),
  }
);

const createText = await resp.text();

console.log(`[${traceId}] OJS RESPONSE`, {
  step: "createSubmission",
  status: resp.status,
  ok: resp.ok,
  contentType: resp.headers.get("content-type"),
  preview: createText.slice(0, 1000),
});

steps.push({
  step: "createSubmission",
  status: resp.status,
  ok: resp.ok,
});

let submission = null;
try {
  submission = JSON.parse(createText);
} catch (_) {}

if (!resp.ok || !submission?.id || !submission?.currentPublicationId) {
  return res.status(resp.status).json({
    ok: false,
    createResponse: createText,
  });
}

const submissionId = submission.id;
const publicationId = submission.currentPublicationId;

const patchResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/publications/${publicationId}`,
  {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      title: {
        en: "Alexandria API Test Submission"
      },
      abstract: {
        en: "Temporary API test submission."
      },
      sectionId: c.ojs_section_default_id
    }),
  }
);

const patchText = await patchResp.text();

console.log(`[${traceId}] OJS RESPONSE`, {
  step: "putMetadata",
  status: patchResp.status,
  ok: patchResp.ok,
  contentType: patchResp.headers.get("content-type"),
  preview: patchText.slice(0, 1000),
});

steps.push({
  step: "putMetadata",
  status: patchResp.status,
  ok: patchResp.ok,
});


const filesResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/files`,
  {
    method: "GET",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
  }
);

const filesText = await filesResp.text();

console.log(`[${traceId}] OJS RESPONSE`, {
  step: "listFiles",
  status: filesResp.status,
  ok: filesResp.ok,
  contentType: filesResp.headers.get("content-type"),
  preview: filesText.slice(0, 1000),
});

steps.push({
  step: "listFiles",
  status: filesResp.status,
  ok: filesResp.ok,
});

const packagePath = path.join(
  UPLOAD_ROOT,
  "authors",
  "14",
  "submission",
  "final-package.pdf"
);

const fileBytes = fs.readFileSync(packagePath);

const form = new FormData();
form.append(
  "file",
  new Blob([fileBytes], { type: "application/pdf" }),
  "final-package.pdf"
);
form.append("name[en]", "Final Article Package");
form.append("genreId", "1");
form.append("fileStage", "2");

const uploadResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/files`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
    body: form,
  }
);

const uploadText = await uploadResp.text();

console.log(`[${traceId}] OJS RESPONSE`, {
  step: "uploadSubmissionFile",
  status: uploadResp.status,
  ok: uploadResp.ok,
  contentType: uploadResp.headers.get("content-type"),
  preview: uploadText.slice(0, 1000),
});

steps.push({
  step: "uploadSubmissionFile",
  status: uploadResp.status,
  ok: uploadResp.ok,
});

let uploadJson = null;
try {
  uploadJson = JSON.parse(uploadText);
} catch {}

const articleSubmissionFileId = uploadJson?.id ?? null;

console.log(`[${traceId}] IDS`, {
  submissionId,
  publicationId,
  articleSubmissionFileId,
});

// 1. Create galley row
const galleyInsert = await q(
     `INSERT INTO alexandr_journal.publication_galleys
     (locale, publication_id, label, submission_file_id, seq, remote_url, is_approved, url_path, doi_id)
   VALUES
     ('en', ?, 'PDF', ?, 0, NULL, 0, NULL, NULL)`,
  [publicationId, articleSubmissionFileId]
);

const galleyId = galleyInsert.insertId;

// 2. Link uploaded file as public galley file
await q(
  `UPDATE alexandr_journal.submission_files
   SET file_stage = 10,
       assoc_type = 521,
       assoc_id = ?
   WHERE submission_file_id = ?`,
  [galleyId, articleSubmissionFileId]
);

// 3. Publish publication into issue 1
await q(
  `UPDATE alexandr_journal.publications
   SET issue_id = 1,
       date_published = CURDATE(),
       status = 3
   WHERE publication_id = ?`,
  [publicationId]
);

// 4. Mark submission as published / production-stage
await q(
  `UPDATE alexandr_journal.submissions
   SET stage_id = 5,
       status = 3,
       submission_progress = '',
       date_last_activity = NOW()
   WHERE submission_id = ?`,
  [submissionId]
);

const verifyResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/publications/${publicationId}`,
  {
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
  }
);

const verifyText = await verifyResp.text();


const galleyListResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/publications/${publicationId}/galleys`,
  {
    method: "GET",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
  }
);

const galleyListText = await galleyListResp.text();

console.log(`[${traceId}] OJS RESPONSE`, {
  step: "listGalleys",
  status: galleyListResp.status,
  ok: galleyListResp.ok,
  contentType: galleyListResp.headers.get("content-type"),
  preview: galleyListText.slice(0, 1000),
});

steps.push({
  step: "listGalleys",
  status: galleyListResp.status,
  ok: galleyListResp.ok,
});

return res.json({
  ok: true,
  traceId,
  submissionId,
  publicationId,
  articleSubmissionFileId,
  galleyId,
  verifyStatus: verifyResp.status,
  verifyResponse: verifyText,
  steps,
});

  } catch (e) {
    console.error("[ojs-create-test]", e);

    return res.status(500).json({
      ok: false,
      error: String(e),
    });
  }
});

  return router;
}
