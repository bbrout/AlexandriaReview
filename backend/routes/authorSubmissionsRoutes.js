import {
    withSubmissionTransaction,
    SubmissionCommitUnknown
} from "../lib/services/submission-transaction.js";

import {
    requireTrustedOrigin
} from "../lib/services/wallet-authorization.js";

import {
  removeSupersededFile
} from '../lib/services/revision-cleanup.js';

import {
  createReviewLifecycle,
  ReviewLifecycleError
} from '../lib/services/review-lifecycle.js';

import {
  randomUUID as revisionUUID
} from 'node:crypto';

// backend/routes/authorSubmissionsRoutes.js
import express from "express";
import path from "node:path";
import fs from "node:fs";
import multer from "multer";
import PDFDocument from "pdfkit";
import dotenv from "dotenv";
import crypto from "node:crypto";
import { verifyMessage } from "ethers";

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

function absUploadPath(relPath) {
  if (typeof relPath !== "string" || !relPath.trim()) {
    throw new Error("invalid_upload_path");
  }

  const resolved = path.resolve(UPLOAD_ROOT, relPath);
  const relative = path.relative(UPLOAD_ROOT, resolved);

  if (!relative || relative === ".." ||
      relative.startsWith(".." + path.sep) ||
      path.isAbsolute(relative)) {
    throw new Error("invalid_upload_path");
  }

  return resolved;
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
    const stream = fs.createWriteStream(filePath, {
      flags: "wx",
      mode: 0o640
    });

    doc.on("error", error => stream.destroy(error));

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
  const reviewLifecycle = createReviewLifecycle({ db });

  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 }, // per file
  });

  router.get("/list",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
    try {
      const wallet = String(req.query.wallet || "")
        .toLowerCase()
        .trim();

      if (!wallet) {
        return res.status(400).json({
          ok: false,
          error: "missing_wallet",
        });
      }

      const rows = await q(
        `SELECT
           s.id,
           s.paper_original_name,
s.status,
s.created_at,
s.published_at,
(
  s.status <> 'published'
  AND NOT EXISTS (
    SELECT 1
    FROM author_reviewer_bids b
    WHERE b.submission_id = s.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM author_reviewer_contracts c
    WHERE c.submission_id = s.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM author_reviewer_blacklist bl
    WHERE bl.submission_id = s.id
  )
) AS can_delete
         FROM submissions s
         JOIN authors a ON a.id = s.author_id
         WHERE a.wallet = ?
         ORDER BY s.created_at DESC, s.id DESC`,
        [wallet]
      );
      return res.json({
        ok: true,
        submissions: rows,
      });
    } catch (err) {
      console.error("[author/submissions/list] error", err);
      return res.status(500).json({
        ok: false,
        error: "server_error",
      });
    }
  });

  // POST /api/author/submissions/delete/challenge
  router.post("/delete/challenge",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.body?.wallet
    }),
    async (req, res) => {
    try {
      const submissionId = Number(req.body?.submissionId);
      const wallet = String(req.body?.wallet || "").toLowerCase().trim();

      if (!Number.isSafeInteger(submissionId) || submissionId <= 0 ||
          !/^0x[a-f0-9]{40}$/.test(wallet)) {
        return res.status(400).json({
          ok: false,
          error: "invalid_request",
        });
      }

      const rows = await q(
        `SELECT s.id, s.author_id, a.wallet
         FROM submissions s
         JOIN authors a ON a.id = s.author_id
         WHERE s.id = ? AND LOWER(a.wallet) = ?
         LIMIT 1`,
        [submissionId, wallet]
      );

      if (!rows.length) {
        return res.status(404).json({
          ok: false,
          error: "submission_not_found",
        });
      }

      const nonce = crypto.randomBytes(32).toString("hex");
      const expiresAt = Date.now() + 5 * 60 * 1000;

      const message =
        `Alexandria Review — Delete Submission\n` +
        `Submission ID: ${submissionId}\n` +
        `Wallet: ${wallet}\n` +
        `Nonce: ${nonce}\n` +
        `Purpose: Authorize deletion of this submission`;

      req.session.authorDeleteChallenge = {
        submissionId,
        authorId: rows[0].author_id,
        wallet,
        message,
        expiresAt,
      };

      req.session.authorDeleteVerified = null;

      return res.json({
        ok: true,
        message,
        expiresAt,
      });
    } catch (err) {
      console.error("[author/delete/challenge] error:", err);
      return res.status(500).json({
        ok: false,
        error: "server_error",
      });
    }
  });

  // POST /api/author/submissions/delete/verify
  router.post("/delete/verify",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author"),
    async (req, res) => {
    try {
      const challenge = req.session?.authorDeleteChallenge;
      const signature = req.body?.signature;

      // Consume the challenge and invalidate previous authorization.
      req.session.authorDeleteChallenge = null;
      req.session.authorDeleteVerified = null;

      if (
          !challenge ||
          Date.now() > challenge.expiresAt ||
          String(challenge.authorId) !== String(req.walletIdentity.id) ||
          challenge.wallet !== req.walletIdentity.wallet
      ) {
        return res.status(403).json({
          ok: false,
          error: "challenge_missing_or_expired",
        });
      }

      if (typeof signature !== "string") {
        return res.status(400).json({
          ok: false,
          error: "missing_signature",
        });
      }

      const recoveredWallet = verifyMessage(
        challenge.message,
        signature
      ).toLowerCase();

      // Verify against the current registered author wallet.
      const rows = await q(
        `SELECT id, wallet
         FROM authors
         WHERE id = ?
         LIMIT 1`,
        [challenge.authorId]
      );

      if (
        !rows.length ||
        recoveredWallet !== String(rows[0].wallet).toLowerCase() ||
        recoveredWallet !== challenge.wallet
      ) {
        return res.status(403).json({
          ok: false,
          error: "wallet_verification_failed",
        });
      }

      // Create a database-backed, single-use deletion authorization.
      const token = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");

      const expiresAt = Date.now() + 5 * 60 * 1000;

      await q(
        `INSERT INTO author_submission_delete_authorizations
           (token_hash, submission_id, author_id, expires_at)
         VALUES (?, ?, ?, FROM_UNIXTIME(?))`,
        [
          tokenHash,
          challenge.submissionId,
          challenge.authorId,
          Math.floor(expiresAt / 1000),
        ]
      );

      req.session.authorDeleteVerified = {
        submissionId: challenge.submissionId,
        authorId: challenge.authorId,
        wallet: recoveredWallet,
        token,
        expiresAt,
      };

      return res.json({
        ok: true,
        verified: true,
      });
    } catch (err) {
      console.error("[author/delete/verify] error:", err);
      return res.status(400).json({
        ok: false,
        error: "invalid_signature",
      });
    }
  });

  // DELETE /api/author/submissions/:id
  router.delete("/:id",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author"),
    async (req, res) => {
    const submissionId = Number(req.params.id);
    const verified = req.session?.authorDeleteVerified;

    // Consume authorization immediately: one deletion attempt per signature.
    req.session.authorDeleteVerified = null;

    if (!Number.isSafeInteger(submissionId) || submissionId <= 0) {
      return res.status(400).json({
        ok: false,
        error: "invalid_submission_id",
      });
    }

    if (
      !verified ||
      String(verified.authorId) !== String(req.walletIdentity.id) ||
      verified.wallet !== req.walletIdentity.wallet ||
      typeof verified.token !== "string" ||
      !/^[a-f0-9]{64}$/.test(verified.token) ||
      Number(verified.submissionId) !== submissionId ||
      Date.now() > verified.expiresAt
    ) {
      return res.status(403).json({
        ok: false,
        error: "wallet_verification_required",
      });
    }

    let conn;

    try {
      conn = await db.promise().getConnection();
      await conn.beginTransaction();
      // Atomically consume the single-use wallet authorization.
      const tokenHash = crypto
        .createHash("sha256")
        .update(verified.token)
        .digest("hex");

      const [authorization] = await conn.query(
        `UPDATE author_submission_delete_authorizations
         SET consumed_at = NOW()
         WHERE token_hash = ?
           AND submission_id = ?
           AND author_id = ?
           AND consumed_at IS NULL
           AND expires_at > NOW()`,
        [tokenHash, submissionId, verified.authorId]
      );

      if (authorization.affectedRows !== 1) {
        await conn.rollback();
        return res.status(403).json({
          ok: false,
          error: "delete_authorization_invalid_or_used",
        });
      }


      // Lock the submission and verify its current registered owner.
      const [rows] = await conn.query(
        `SELECT s.id, s.status, s.author_id, a.wallet
         FROM submissions s
         JOIN authors a ON a.id = s.author_id
         WHERE s.id = ?
         FOR UPDATE`,
        [submissionId]
      );

      if (
        rows.length !== 1 ||
        Number(rows[0].author_id) !== Number(verified.authorId) ||
        String(rows[0].wallet).toLowerCase() !== verified.wallet
      ) {
        await conn.commit();
        return res.status(403).json({
          ok: false,
          error: "submission_ownership_failed",
        });
      }

      if (rows[0].status === "published") {
        await conn.commit();
        return res.status(409).json({
          ok: false,
          error: "published_submission",
        });
      }

      // Check every dependent table before deleting the submission.
      // Lock dependent records and check current database state.
      const dependencyTables = [
        "author_reviewer_bids",
        "author_reviewer_contracts",
        "author_reviewer_blacklist",
      ];

      for (const table of dependencyTables) {
        const [related] = await conn.query(
          `SELECT submission_id
           FROM ${table}
           WHERE submission_id = ?
           LIMIT 1
           FOR UPDATE`,
          [submissionId]
        );

        if (related.length > 0) {
          await conn.commit();
          return res.status(409).json({
            ok: false,
            error: "submission_has_review_history",
          });
        }
      }
      const [result] = await conn.query(
        `DELETE FROM submissions
         WHERE id = ? AND author_id = ? AND status <> 'published'`,
        [submissionId, verified.authorId]
      );

      if (result.affectedRows !== 1) {
        await conn.commit();
        return res.status(409).json({
          ok: false,
          error: "deletion_conditions_changed",
        });
      }

      await conn.commit();

      // Remove the manuscript files after successful database deletion.
      const submissionDir = path.join(
        UPLOAD_ROOT,
        "authors",
        String(verified.authorId),
        "submissions",
        String(submissionId)
      );

      try {
        await fs.promises.rm(submissionDir, {
          recursive: true,
          force: true,
        });
        console.log("[author/delete] files removed:", submissionDir);
      } catch (fileErr) {
        console.error(
          "[author/delete] DATABASE DELETED BUT FILE CLEANUP FAILED:",
          submissionDir,
          fileErr
        );
      }

      return res.json({
        ok: true,
        deletedSubmissionId: submissionId,
      });
    } catch (err) {
      if (conn) {
        try {
          await conn.rollback();
        } catch (rollbackErr) {
          console.error("[author/delete] rollback error:", rollbackErr);
        }
      }

      console.error("[author/delete] error:", err);

      return res.status(500).json({
        ok: false,
        error: "server_error",
      });
    } finally {
      if (conn) conn.release();
    }
  });

  router.post(
    "/upload",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author"),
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

        if (
            wallet !== req.walletIdentity.wallet ||
            orcid_id !== req.walletIdentity.orcidId
        ) {
            return res.status(403).json({
                ok: false,
                error: "authenticated_identity_mismatch"
            });
        }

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

        let createdDirectory = null;

        const result = await withSubmissionTransaction(
          db.promise(),
          async connection => {

        const q = async (sql, params = []) => {
          const [rows] = await connection.query(sql, params);
          return rows;
        };

        console.log("[UPLOAD] step 3: locked author lookup");
        const arows = await q(
          `SELECT id, orcid_id, wallet, email_verified
         FROM authors
         WHERE wallet = ?
         LIMIT 1 FOR UPDATE`,
          [wallet]
        );
        if (!arows.length) {
          return { status: 404, body: { ok: false, error: "author_not_found" } };
        }
        const author = arows[0];

        if (String(author.id) !== String(req.walletIdentity.id)) {
            return {
                status: 403,
                body: {
                    ok: false,
                    error: "authenticated_author_mismatch"
                }
            };
        }

        if (
            String(author.orcid_id) !== orcid_id ||
            Number(author.email_verified) !== 1
        ) {
          return { status: 409, body: { ok: false, error: "orcid_mismatch" } };
        }

        // One submission per author for now
        // Allow one active submission per author.
        // A submission is inactive only when its contract is fulfilled.
        // Allow one active submission per author.
// Published submissions do not count as active.
const existing = await q(
  `SELECT id
   FROM submissions
   WHERE author_id = ?
     AND status <> 'published'
   LIMIT 1 FOR UPDATE`,
  [author.id]
);
        if (existing.length) {
          return {
            status: 409,
            body: {
              ok: false,
              error: "submission_already_exists"
            }
          };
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
        const subDir = path.join(authorDir, "submissions", String(submissionId));
        const parentDir = path.dirname(subDir);

        ensureDir(parentDir);

        if (fs.realpathSync(parentDir) !== parentDir) {
          throw new Error("noncanonical_submission_directory");
        }

        // Never overwrite an existing submission directory.
        fs.mkdirSync(subDir, { mode: 0o750 });
        createdDirectory = subDir;

        const paperPath = path.join(subDir, "submission.pdf");
        const abstractPath = path.join(subDir, "abstract.pdf");
        const titlePath = path.join(subDir, "title.pdf");
        const namesPath = path.join(subDir, "names.pdf");

        fs.writeFileSync(paperPath, paper.buffer, {
          flag: "wx", mode: 0o640
        });
        fs.writeFileSync(abstractPath, abs.buffer, {
          flag: "wx", mode: 0o640
        });
        await writeSimplePdf(titlePath, "Submission Title", title);
        await writeSimplePdf(namesPath, "Author Names and Affiliations", author_names);


        // store relative paths (relative to UPLOAD_ROOT) so moves are possible later
        const rel = (p) => path.relative(UPLOAD_ROOT, p);

        // Flush every file before committing its database reference.
        for (const file of [
          paperPath, abstractPath, titlePath, namesPath
        ]) {
          const fd = fs.openSync(file, "r");

          try {
            fs.fsyncSync(fd);
          } finally {
            fs.closeSync(fd);
          }
        }

        // Persist directory entries, including newly created ancestors.
        for (
          let directory = subDir;
          ;
          directory = path.dirname(directory)
        ) {
          const fd = fs.openSync(directory, "r");

          try {
            fs.fsyncSync(fd);
          } finally {
            fs.closeSync(fd);
          }

          if (directory === UPLOAD_ROOT) break;
        }

        const titleStats = fs.statSync(titlePath);
        const namesStats = fs.statSync(namesPath);

        const updated = await q(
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

        if (updated.affectedRows !== 1) {
          throw new Error("submission_metadata_update_failed");
        }

        return {
          status: 200,
          body: {
            ok: true,
            submission_id: submissionId
          }
        };

          },
          async () => {
            if (createdDirectory) {
              fs.rmSync(createdDirectory, {
                recursive: true,
                force: true
              });
            }
          }
        );

        return res.status(result.status).json(result.body);
      } catch (err) {
        if (err instanceof SubmissionCommitUnknown) {
          return res.status(503).json({
            ok: false,
            error: "submission_commit_outcome_unknown",
            message: "Check your submissions before attempting another upload."
          });
        }

        console.error("[author/submissions/upload] error", err);
        return res.status(500).json({ ok: false, error: "server_error" });
      }
    }
  );

router.get("/revisions/pending",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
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

router.post("/revisions/upload",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author"),
    upload.fields([
    { name: "paper", maxCount: 1 },
    { name: "abstract", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const wallet = String(req.body.wallet || "").trim();
      if (wallet.toLowerCase() !== req.walletIdentity.wallet) {
        return res.status(403).json({
          ok: false,
          error: "identity_wallet_mismatch"
        });
      }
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


      const result = await reviewLifecycle.mutate({
        contractId,
        actorRole: "author",
        actorId: req.walletIdentity.id,
        operation: "upload_revision"
      }, async ({
        connection,
        contract,
        submission,
        transition
      }) => {
        const revisionNumber = transition.revisionNumber;

        const [reviewers] = await connection.execute(
          `SELECT email, nickname
           FROM reviewers
           WHERE id = ?`,
          [contract.reviewer_id]
        );

        if (reviewers.length !== 1) {
          throw new ReviewLifecycleError(
            "reviewer_not_found"
          );
        }

        const subDir = path.dirname(
          absUploadPath(submission.paper_storage_path)
        );

        const root = fs.realpathSync(UPLOAD_ROOT);
        const actualDir = fs.realpathSync(subDir);

        const expectedDir = path.join(
          root,
          "authors",
          String(contract.author_id),
          "submissions",
          String(contract.submission_id)
        );

        if (actualDir !== expectedDir) {
          throw new ReviewLifecycleError(
            "revision_storage_identity_mismatch"
          );
        }

        const updates = [];
        const params = [];
        const supersededFiles = [];

        const files = [
          ["paper", paper],
          ["abstract", abs]
        ];

        for (const [kind, file] of files) {
          if (!file) continue;

          if (
            !Buffer.isBuffer(file.buffer) ||
            file.buffer.length !== file.size ||
            file.buffer.length < 5 ||
            file.buffer.subarray(0, 5).toString() !== "%PDF-"
          ) {
            throw new ReviewLifecycleError(
              "invalid_revision_pdf",
              400
            );
          }
        }

        const suffix = revisionUUID();

        for (const [kind, file] of files) {
          if (!file) continue;

          const destination = path.join(
            actualDir,
            `${kind}-revision-${revisionNumber}-${suffix}.pdf`
          );

          const fd = fs.openSync(
            destination,
            "wx",
            0o640
          );

          try {
            fs.writeFileSync(fd, file.buffer);
            fs.fsyncSync(fd);
          } finally {
            fs.closeSync(fd);
          }

          supersededFiles.push({
            kind,
            directory: actualDir,
            previousPath: absUploadPath(
              submission[`${kind}_storage_path`]
            ),
            replacementPath: destination
          });

          updates.push(
            `${kind}_storage_path = ?`,
            `${kind}_original_name = ?`,
            `${kind}_mime = ?`,
            `${kind}_size_bytes = ?`
          );

          params.push(
            rel(destination),
            file.originalname,
            "application/pdf",
            file.buffer.length
          );
        }

        const dirFd = fs.openSync(actualDir, "r");

        try {
          fs.fsyncSync(dirFd);
        } finally {
          fs.closeSync(dirFd);
        }

        updates.push("updated_at = UTC_TIMESTAMP()");
        params.push(contract.submission_id);

        const [updatedSubmission] =
          await connection.execute(
            `UPDATE submissions
             SET ${updates.join(", ")}
             WHERE id = ?`,
            params
          );

        if (updatedSubmission.affectedRows !== 1) {
          throw new Error(
            "revision_submission_update_failed"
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
           VALUES (?, 'author', 'revision_uploaded', ?, ?)`,
          [
            contractId,
            revisionNumber,
            "Author uploaded revised file(s)."
          ]
        );

        if (event.affectedRows !== 1) {
          throw new Error(
            "revision_event_insert_failed"
          );
        }

        const [updatedContract] =
          await connection.execute(
            `UPDATE author_reviewer_contracts
             SET review_due_at = DATE_ADD(
                   UTC_TIMESTAMP(),
                   INTERVAL turnaround_days DAY
                 ),
                 updated_at = UTC_TIMESTAMP()
             WHERE id = ?
               AND contract_status = 'active'
               AND review_outcome IS NULL
               AND current_revision = ?`,
            [contractId, revisionNumber]
          );

        if (updatedContract.affectedRows !== 1) {
          throw new Error(
            "revision_contract_update_failed"
          );
        }

        const [dueRows] = await connection.execute(
          `SELECT review_due_at
           FROM author_reviewer_contracts
           WHERE id = ?`,
          [contractId]
        );

        return {
          revisionNumber,
          supersededFiles,
          reviewDueAt: dueRows[0]?.review_due_at || null,
          c: {
            ...contract,
            reviewer_email: reviewers[0].email,
            reviewer_nickname: reviewers[0].nickname,
            paper_original_name:
              paper?.originalname ||
              submission.paper_original_name
          }
        };
      });

      const {
        c,
        revisionNumber,
        reviewDueAt,
        supersededFiles
      } = result;

      // Only reached after the revision transaction commits.
      // Recheck authoritative file references before deleting.

      try {
        await reviewLifecycle.cleanupRevision({
          contractId,
          authorId: author.id,
          supersededFiles,
          removeFile: removeSupersededFile,
          resolvePath: absUploadPath
        });
      } catch (cleanupError) {
        console.error(
          "Revision cleanup deferred",
          contractId,
          cleanupError.message
        );
      }

try {
if (typeof sendMail === "function" && c.reviewer_email) {
  const apiBase = process.env.API_BASE || "https://ar-api.alexandriareview.org";

  const submissionUrl =
    `${apiBase}/api/proposals/author-reviewer/reviewer/submission?token=${c.reviewer_submission_token}`;

  const abstractUrl =
    `${apiBase}/api/proposals/author-reviewer/reviewer/contract-abstract?token=${c.reviewer_abstract_token}`;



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
} catch (notificationError) {
  console.error(
    "Author revision notification failed",
    contractId,
    notificationError.message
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

      console.error("POST /author/revisions/upload error:", e);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  }
);

  return router;
}
