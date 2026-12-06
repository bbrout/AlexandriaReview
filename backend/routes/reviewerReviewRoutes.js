import {
    requireTrustedOrigin
} from "../lib/services/wallet-authorization.js";

import {
  normalizeReviewText
} from "../lib/services/review-text.js";

import {
  requireUncommittedPackage
} from "../lib/services/final-package-protection.js";

import {
  createHash as finalPackageHash,
  randomUUID as finalPackageUUID
} from 'node:crypto';

import {
    createReviewLifecycle,
    ReviewLifecycleError
} from '../lib/services/review-lifecycle.js';

import express from "express";
import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { PDFDocument as PdfLibDocument } from "pdf-lib";
import { execFileSync } from "node:child_process";
export default function reviewerReviewRoutes(db, deps = {}) {
  const { sendMail, BASE_URL } = deps;
  const router = express.Router();
  const reviewLifecycle = createReviewLifecycle({ db });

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

function normalizeTitle(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map(s => s.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/[ \t]+/g, " ")
    .trim();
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

    doc.fontSize(12).text(normalizeReviewText(reviewText), {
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

  router.get("/reviewer/reviews/active",
    deps.walletAuthorization.requireIdentity("reviewer", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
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
  router.post("/reviewer/reviews/:contractId/request-revision",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("reviewer", {
        walletFrom: req => req.body?.wallet
    }),
    async (req, res) => {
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


      const result = await reviewLifecycle.mutate({
        contractId,
        actorRole: "reviewer",
        actorId: req.walletIdentity.id,
        operation: "request_revision"
      }, async ({
        connection,
        contract,
        submission,
        transition
      }) => {
        const nextRevision = transition.revisionNumber;

        const [authors] = await connection.execute(
          `SELECT author_email
           FROM authors
           WHERE id = ?`,
          [contract.author_id]
        );

        if (authors.length !== 1) {
          throw new ReviewLifecycleError(
            "review_author_not_found"
          );
        }

        const [event] = await connection.execute(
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

        if (event.affectedRows !== 1) {
          throw new Error("revision_event_insert_failed");
        }

        const [updated] = await connection.execute(
          `UPDATE author_reviewer_contracts
           SET current_revision = ?,
               review_due_at = NULL,
               updated_at = UTC_TIMESTAMP()
           WHERE id = ?
             AND contract_status = 'active'
             AND review_outcome IS NULL
             AND current_revision = ?`,
          [
            nextRevision,
            contractId,
            contract.current_revision
          ]
        );

        if (updated.affectedRows !== 1) {
          throw new ReviewLifecycleError(
            "revision_contract_update_failed"
          );
        }

        return {
          nextRevision,
          c: {
            author_email: authors[0].author_email,
            paper_original_name:
              submission.paper_original_name
          }
        };
      });

      const { c, nextRevision } = result;

      try {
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

      } catch (notificationError) {
        console.error(
          "Revision notification failed",
          contractId,
          notificationError.message
        );
      }

      return res.json({
        ok: true,
        contract_id: contractId,
        revision_number: nextRevision,
      });
    } catch (e) {
      if (e instanceof ReviewLifecycleError) {
        return res.status(e.status).json({
          ok: false,
          error: e.code
        });
      }

      if (e.code === "PUBLICATION_COMMIT_OUTCOME_UNKNOWN") {
        return res.status(503).json({
          ok: false,
          error: "revision_commit_outcome_unknown",
          message: "Refresh the contract before retrying."
        });
      }

      console.error("POST /reviewer/reviews/:contractId/request-revision error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

router.get("/reviewer/reviews/:contractId/final-review/context",
    deps.walletAuthorization.requireIdentity("reviewer", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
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

router.post("/reviewer/reviews/:contractId/final-review",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("reviewer", {
        walletFrom: req => req.body?.wallet
    }),
    async (req, res) => {
  try {

    const contractId = Number(req.params.contractId);

    if (!Number.isInteger(contractId) || contractId <= 0) {
      return res.status(400).json({ ok: false, error: "invalid_contract_id" });
    }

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


    if (Buffer.byteLength(reviewText, "utf8") > 1024 * 1024) {
      return res.status(413).json({
        ok: false,
        error: "review_text_too_large"
      });
    }

    const reviewers = await q(
      `SELECT id, nickname, wallet_address
       FROM reviewers
       WHERE LOWER(wallet_address) = LOWER(?)
       LIMIT 2`,
      [wallet]
    );

    if (reviewers.length !== 1) {
      return res.status(403).json({
        ok: false,
        error: "reviewer_not_found"
      });
    }

    const reviewer = reviewers[0];

    const result = await reviewLifecycle.mutate({
      contractId,
      actorRole: "reviewer",
      actorId: req.walletIdentity.id,
        operation: "final_review"
    }, async ({
      connection,
      contract,
      submission,
      transition,
      repository
    }) => {
      const [journals] = await connection.execute(
        `SELECT
           id,
           name AS journal_name,
           status,
           ojs_base_url,
           ojs_enabled,
           ojs_section_default_id,
           ojs_section_unacceptable_id
         FROM journals
         WHERE id = ?
         FOR UPDATE`,
        [contract.selected_journal_id]
      );

      if (
        journals.length !== 1 ||
        journals[0].status !== "active" ||
        Number(journals[0].ojs_enabled) !== 1
      ) {
        throw new ReviewLifecycleError(
          "publication_journal_unavailable"
        );
      }

      const journal = journals[0];

      const targetSectionId =
        decision === "acceptable"
          ? journal.ojs_section_default_id
          : journal.ojs_section_unacceptable_id;

      if (
        !Number.isSafeInteger(Number(targetSectionId)) ||
        Number(targetSectionId) <= 0
      ) {
        throw new ReviewLifecycleError(
          "publication_section_unavailable"
        );
      }

      const c = {
        ...contract,
        ...submission,
        ...journal,
        reviewer_nickname: reviewer.nickname
      };


      const submissionDir = fs.realpathSync(
        path.dirname(
          absUploadPath(submission.paper_storage_path)
        )
      );

      const expectedDir = path.join(
        fs.realpathSync(UPLOAD_ROOT),
        "authors",
        String(contract.author_id),
        "submissions",
        String(contract.submission_id)
      );

      if (submissionDir !== expectedDir) {
        throw new ReviewLifecycleError(
          "final_review_storage_identity_mismatch"
        );
      }

      for (const key of [
        "title_storage_path",
        "names_storage_path",
        "abstract_storage_path",
        "paper_storage_path"
      ]) {
        const source = absUploadPath(submission[key]);
        const stats = fs.lstatSync(source);

        if (
          path.dirname(source) !== submissionDir ||
          fs.realpathSync(source) !== source ||
          !stats.isFile() ||
          stats.isSymbolicLink() ||
          stats.nlink !== 1 ||
          stats.size < 5
        ) {
          throw new ReviewLifecycleError(
            "invalid_final_review_source"
          );
        }
      }

      // The submission lock serializes package creation.
      // Protect files referenced by any existing job or
      // committed review event, not just this contract.

      try {
        await requireUncommittedPackage({
          connection,
          submissionId: contract.submission_id,
          directory: submissionDir,
          uploadRoot: fs.realpathSync(UPLOAD_ROOT)
        });
      } catch (error) {
        throw new ReviewLifecycleError(
          error.code || "final_package_protection_failed"
        );
      }

      // The lifecycle transaction holds the contract and
      // submission locks. No publication job exists yet.
      //
      // Generate into a private staging directory, then
      // install the complete files before committing SQL.

      const stage = path.join(
        submissionDir,
        ".final-review-" + finalPackageUUID()
      );

      fs.mkdirSync(stage, { mode: 0o750 });

      const reviewPdfPath = path.join(stage, "review.pdf");
      const finalPackagePath = path.join(
        stage, "final-package.pdf"
      );

      const frontMatterPath = path.join(
        stage, "front-matter.pdf"
      );

      try {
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

        if (
          !reviewStats.isFile() ||
          !packageStats.isFile() ||
          reviewStats.size < 5 ||
          packageStats.size < 5 ||
          packageStats.size > 32 * 1024 * 1024
        ) {
          throw new ReviewLifecycleError(
            "invalid_final_review_package"
          );
        }

        const packageBuffer = fs.readFileSync(
          finalPackagePath
        );

        if (
          packageBuffer.length !== packageStats.size ||
          packageBuffer.subarray(0, 5).toString() !== "%PDF-"
        ) {
          throw new ReviewLifecycleError(
            "invalid_final_review_package"
          );
        }

        const packageSha256 = finalPackageHash("sha256")
          .update(packageBuffer)
          .digest("hex");

        const installedReview = path.join(
          submissionDir, "review.pdf"
        );

        const installedPackage = path.join(
          submissionDir, "final-package.pdf"
        );

        // A previous interrupted transaction may have
        // left these filenames behind. The lifecycle
        // guard has established that no final event or
        // publication job exists for this contract.

        for (const [source, destination] of [
          [reviewPdfPath, installedReview],
          [finalPackagePath, installedPackage]
        ]) {
          const fd = fs.openSync(source, "r");

          try {
            fs.fsyncSync(fd);
          } finally {
            fs.closeSync(fd);
          }

          fs.renameSync(source, destination);
        }

        const directoryFd = fs.openSync(
          submissionDir, "r"
        );

        try {
          fs.fsyncSync(directoryFd);
        } finally {
          fs.closeSync(directoryFd);
        }

        const reviewRelativePath = path.relative(
          UPLOAD_ROOT, installedReview
        ).replace(/\\/g, "/");

        const packageRelativePath = path.relative(
          UPLOAD_ROOT, installedPackage
        ).replace(/\\/g, "/");

        const [event] = await connection.execute(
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
           VALUES (
             ?, 'reviewer', 'final_review_uploaded',
             ?, ?, ?, ?, ?, ?
           )`,
          [
            contractId,
            transition.revisionNumber,
            `Final review uploaded. Decision: ${decision}.`,
            reviewRelativePath,
            "review.pdf",
            "application/pdf",
            reviewStats.size
          ]
        );

        if (event.affectedRows !== 1) {
          throw new Error("final_review_event_insert_failed");
        }

        const [updated] = await connection.execute(
          `UPDATE author_reviewer_contracts
           SET review_outcome = ?,
               updated_at = UTC_TIMESTAMP()
           WHERE id = ?
             AND contract_status = 'active'
             AND escrow_locked = 1
             AND settlement_status = 'not_started'
             AND review_outcome IS NULL`,
          [decision, contractId]
        );

        if (updated.affectedRows !== 1) {
          throw new Error("final_review_contract_update_failed");
        }

        const [reviewed] = await connection.execute(
          `UPDATE submissions
           SET status = 'reviewed',
               updated_at = UTC_TIMESTAMP()
           WHERE id = ?
             AND status IN (
               'uploaded', 'submitted', 'under_review'
             )`,
          [contract.submission_id]
        );

        if (reviewed.affectedRows !== 1) {
          throw new Error("final_review_submission_update_failed");
        }

        const journalId = Number(
          contract.selected_journal_id
        );

        const submissionId = Number(
          contract.submission_id
        );

        const publication =
          await repository.createJobInTransaction(
            connection,
            {
              contractId,
              journalId,
              submissionId,
              integrationType: "ojs",
              integrationIdentifier:
                `ar-contract-${contractId}-submission-${submissionId}-journal-${journalId}`,
              packageSha256,
              packageBytes: packageStats.size
            }
          );

        if (
          publication.created !== true ||
          !publication.job?.id
        ) {
          throw new Error("final_review_job_creation_failed");
        }

        return {
          ok: true,
          contract_id: contractId,
          decision,
          publication_job_id: publication.job.id,
          publication_status: "queued",
          review_pdf: {
            path: reviewRelativePath,
            size_bytes: reviewStats.size
          },
          final_package_pdf: {
            path: packageRelativePath,
            size_bytes: packageStats.size
          },
          ojs: {
            enabled: true,
            journal_name: journal.journal_name,
            ojs_base_url: journal.ojs_base_url,
            target_section_id: targetSectionId
          }
        };

      } finally {
        // Only temporary staging files are removed.
        // Installed PDFs survive rollback or uncertain
        // commit and can be recovered or replaced safely.

        try {
          fs.rmSync(stage, {
            recursive: true,
            force: true
          });
        } catch (cleanupError) {
          console.error(
            "Final review staging cleanup deferred",
            contractId,
            cleanupError.message
          );
        }
      }
    });

    return res.json(result);

  } catch (e) {
    if (e instanceof ReviewLifecycleError) {
      return res.status(e.status).json({
        ok: false,
        error: e.code
      });
    }

    if (e.code === "PUBLICATION_COMMIT_OUTCOME_UNKNOWN") {
      return res.status(503).json({
        ok: false,
        error: "final_review_commit_outcome_unknown",
        message: "Refresh the contract before retrying."
      });
    }

    console.error("[reviewer/final-review POST] error:", e);

    return res.status(500).json({
      ok: false,
      error: "server_error"
    });
  }
});


router.post("/reviewer/reviews/:contractId/ojs-publish",
  (req, res) => {
    return res.status(410).json({
      ok: false,
      error: "legacy_publication_endpoint_retired",
      message:
        "Publication is managed by the automatic publication queue."
    });
  }
);

  return router;
}
