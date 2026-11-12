import express from "express";
import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { PDFDocument as PdfLibDocument } from "pdf-lib";
import { execFileSync } from "node:child_process";
import { ethers } from "ethers";

const ESCROW_CONTRACT_ADDRESS =
  process.env.ESCROW_CONTRACT_ADDRESS;

const RPC_URL =
  process.env.RPC_URL;

const DEPLOYER_PRIVATE_KEY =
  process.env.DEPLOYER_PRIVATE_KEY;

const escrowAbi = [
  "function releaseFromAuthor(address author, address to, uint256 amount, string reason) external",
];

const escrowProvider =
  new ethers.JsonRpcProvider(RPC_URL);

const escrowSigner =
  new ethers.Wallet(
    DEPLOYER_PRIVATE_KEY,
    escrowProvider
  );

const escrowContract =
  new ethers.Contract(
    ESCROW_CONTRACT_ADDRESS,
    escrowAbi,
    escrowSigner
  );

if (!ESCROW_CONTRACT_ADDRESS)
  throw new Error("ESCROW_CONTRACT_ADDRESS_missing");

if (!RPC_URL)
  throw new Error("RPC_URL_missing");

if (!DEPLOYER_PRIVATE_KEY)
  throw new Error("DEPLOYER_PRIVATE_KEY_missing");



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

async function getOrCreateLatestOjsIssue(c) {
  const issuesResp = await fetch(`${c.ojs_base_url}/api/v1/issues`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
  });

  const issuesText = await issuesResp.text();

  let issuesJson = null;
  try {
    issuesJson = JSON.parse(issuesText);
  } catch {}

  const items = Array.isArray(issuesJson?.items)
    ? issuesJson.items
    : Array.isArray(issuesJson)
      ? issuesJson
      : [];

  if (issuesResp.ok && items.length) {
    const sorted = [...items].sort((a, b) => {
      const ad = new Date(a.datePublished || a.dateCreated || a.lastModified || 0).getTime();
      const bd = new Date(b.datePublished || b.dateCreated || b.lastModified || 0).getTime();
      return bd - ad;
    });

    const latest = sorted[0];
    const id = Number(latest.id ?? latest.issueId);

    if (id) {
      return {
        issueId: id,
        created: false,
        source: "ojs_api",
        issue: latest,
      };
    }
  }

  const issueRows = await q(
    `
    SELECT issue_id
    FROM alexandr_journal.issues
    ORDER BY
      COALESCE(date_published, '1000-01-01') DESC,
      year DESC,
      volume DESC,
      number DESC,
      issue_id DESC
    LIMIT 1
    `
  );

  if (issueRows.length) {
    return {
      issueId: Number(issueRows[0].issue_id),
      created: false,
      source: "ojs_db",
      issue: issueRows[0],
    };
  }

  const year = new Date().getFullYear();

  const issueInsert = await q(
    `
    INSERT INTO alexandr_journal.issues
    (
      journal_id,
      volume,
      number,
      year,
      published,
      current,
      date_published,
      date_notified,
      last_modified,
      access_status,
      open_access_date,
      show_volume,
      show_number,
      show_year,
      show_title,
      style_file_name,
      original_style_file_name,
      url_path,
      doi_id
    )
    VALUES
    (
      1,
      1,
      1,
      ?,
      1,
      1,
      NOW(),
      NULL,
      NOW(),
      0,
      NULL,
      1,
      1,
      1,
      1,
      NULL,
      NULL,
      NULL,
      NULL
    )
    `,
    [year]
  );

  const issueId = issueInsert.insertId;

  await q(
    `
    INSERT INTO alexandr_journal.issue_settings
      (issue_id, locale, setting_name, setting_value)
    VALUES
      (?, 'en', 'title', ?),
      (?, 'en', 'description', '')
    `,
    [
      issueId,
      `Volume 1 Issue 1`,
      issueId,
    ]
  );

  return {
    issueId,
    created: true,
    source: "ojs_db_created",
    issue: {
      issue_id: issueId,
      id: issueId,
      published: true,
      volume: 1,
      number: "1",
      year,
      title: { en: "Volume 1 Issue 1" },
    },
  };
}

async function calculatePublishedContractSettlement(contractId) {
  const rows = await q(
    `
    SELECT
      arc.id AS contract_id,
      arc.author_id,
      arc.reviewer_id,
      arc.submission_id,
      arc.selected_journal_id AS journal_id,
      arc.agreed_eth,
      arc.contract_status,
      arc.escrow_locked,
      arc.reviewer_paid_eth,
      arc.journal_paid_eth,
      arc.ar_paid_eth,

      a.wallet AS author_wallet,
      a.email AS author_email,
      r.wallet_address AS reviewer_wallet,
      r.email AS reviewer_email,
      r.nickname AS reviewer_nickname,

      j.wallet_address AS journal_wallet,
      j.name AS journal_name,
      j.contact_email AS journal_contact_email,

      rjb.agreed_percent AS journal_percent
    FROM author_reviewer_contracts arc
    JOIN authors a
      ON a.id = arc.author_id
    JOIN reviewers r
      ON r.id = arc.reviewer_id
    JOIN journals j
      ON j.id = arc.selected_journal_id
    JOIN reviewer_journal_blacklist rjb
      ON rjb.reviewer_id = arc.reviewer_id
     AND rjb.journal_id = arc.selected_journal_id
     AND rjb.status = 'active'
    WHERE arc.id = ?
    LIMIT 1
    `,
    [contractId]
  );

  if (!rows.length) {
    throw new Error("contract_not_found");
  }

  const c = rows[0];

  if (c.contract_status !== "active") {
    throw new Error(`contract_not_active:${c.contract_status}`);
  }

  if (!c.escrow_locked) {
    throw new Error("escrow_not_locked");
  }

  const settings = await q(
    `
    SELECT setting_name, setting_value
    FROM admin_settings
    WHERE setting_name IN ('ar_fee_eth', 'ar_fee_wallet')
    `
  );

  const settingMap = Object.fromEntries(
    settings.map((s) => [s.setting_name, s.setting_value])
  );

  const arFeeEth = Number(settingMap.ar_fee_eth || 0);
  const arWallet = settingMap.ar_fee_wallet || null;

  if (!arWallet) {
    throw new Error("ar_fee_wallet_missing");
  }

  const agreedEth = Number(c.agreed_eth || 0);
  const journalPercent = Number(c.journal_percent || 0);

  if (!Number.isFinite(agreedEth) || agreedEth <= 0) {
    throw new Error("invalid_agreed_eth");
  }

  if (!Number.isFinite(arFeeEth) || arFeeEth < 0 || arFeeEth >= agreedEth) {
    throw new Error("invalid_ar_fee_eth");
  }

  if (
    !Number.isFinite(journalPercent) ||
    journalPercent < 0 ||
    journalPercent >= 100
  ) {
    throw new Error("invalid_journal_percent");
  }

  if (!c.author_wallet) throw new Error("author_wallet_missing");
  if (!c.reviewer_wallet) throw new Error("reviewer_wallet_missing");
  if (!c.journal_wallet) throw new Error("journal_wallet_missing");

  const latestEscrowRows = await q(
    `
    SELECT
      running_balance_eth,
      running_locked_eth,
      running_available_eth
    FROM author_escrow_transactions
    WHERE author_id = ?
    ORDER BY transaction_at DESC, id DESC
    LIMIT 1
    `,
    [c.author_id]
  );

  if (!latestEscrowRows.length) {
    throw new Error("escrow_ledger_missing");
  }

  const latest = latestEscrowRows[0];

  const lockedEth = Number(latest.running_locked_eth || 0);

  const alreadyPaidEth =
    Number(c.reviewer_paid_eth || 0) +
    Number(c.journal_paid_eth || 0) +
    Number(c.ar_paid_eth || 0);

  const remainingRequiredEth = Math.max(0, agreedEth - alreadyPaidEth);

  if (lockedEth + 1e-12 < remainingRequiredEth) {
    throw new Error(
      `insufficient_locked_escrow: locked=${lockedEth}, required=${remainingRequiredEth}, alreadyPaid=${alreadyPaidEth}`
    );
  }

  const netPoolEth = agreedEth - arFeeEth;
  const journalTotalDueEth = netPoolEth * (journalPercent / 100);
  const reviewerTotalDueEth = netPoolEth - journalTotalDueEth;
  const arTotalDueEth = agreedEth - reviewerTotalDueEth - journalTotalDueEth;

  const reviewerPaidEth = Number(c.reviewer_paid_eth || 0);
  const journalPaidEth = Number(c.journal_paid_eth || 0);
  const arPaidEth = Number(c.ar_paid_eth || 0);

  const reviewerRemainingEth = Math.max(0, reviewerTotalDueEth - reviewerPaidEth);
  const journalRemainingEth = Math.max(0, journalTotalDueEth - journalPaidEth);
  const arRemainingEth = Math.max(0, arTotalDueEth - arPaidEth);

  return {
    contractId: c.contract_id,
    authorId: c.author_id,
    reviewerId: c.reviewer_id,
    journalId: c.journal_id,
    submissionId: c.submission_id,

    authorWallet: c.author_wallet,
    reviewerWallet: c.reviewer_wallet,
    journalWallet: c.journal_wallet,
    arWallet,

    agreedEth,
    arFeeEth,
    journalPercent,
    netPoolEth,

    reviewerTotalDueEth,
    journalTotalDueEth,
    arTotalDueEth,

    reviewerPaidEth,
    journalPaidEth,
    arPaidEth,

    reviewerRemainingEth,
    journalRemainingEth,
    arRemainingEth,

    latestEscrow: {
      runningBalanceEth: Number(latest.running_balance_eth || 0),
      runningLockedEth: Number(latest.running_locked_eth || 0),
      runningAvailableEth: Number(latest.running_available_eth || 0),
    },

    authorEmail: c.author_email,
    reviewerEmail: c.reviewer_email,
    reviewerNickname: c.reviewer_nickname,
    journalName: c.journal_name,
    journalContactEmail: c.journal_contact_email,
  };
}

async function settlePublishedContract(contractId) {
  const steps = [];

  try {
    let settlement = await calculatePublishedContractSettlement(contractId);

    steps.push({ step: "calculated_initial_settlement", ok: true });

    await assertEscrowContractCanPay(settlement);
    steps.push({ step: "escrow_contract_balance_checked", ok: true });

    const reviewerResult = await payReviewerSettlement(settlement);
    steps.push({ step: "pay_reviewer", ...reviewerResult });

    settlement = await calculatePublishedContractSettlement(contractId);

    const journalResult = await payJournalSettlement(settlement);
    steps.push({ step: "pay_journal", ...journalResult });

    settlement = await calculatePublishedContractSettlement(contractId);

    const arResult = await payARSettlement(settlement);
    steps.push({ step: "pay_ar", ...arResult });

    const completed = await completeContractSettlement(contractId);
    steps.push({ step: "complete_contract_settlement", ...completed });

    const finalSettlement = await calculatePublishedContractSettlement(contractId, {
      allowFulfilled: true,
    });

    try {
      const emailResults = await emailSettlementNotices(settlement);

      steps.push({
        step: "email_settlement_notices",
        ok: true,
        emailResults,
      });
    } catch (err) {
      steps.push({
        step: "email_settlement_notices",
        ok: false,
        error: String(err.message || err),
      });
    }

    return {
      ok: true,
      contractId,
      steps,
    };
  } catch (err) {
    await q(
      `
      UPDATE author_reviewer_contracts
      SET
        settlement_status = 'failed',
        settlement_last_error = ?,
        updated_at = NOW()
      WHERE id = ?
      `,
      [String(err.message || err), contractId]
    );

    return {
      ok: false,
      contractId,
      error: String(err.message || err),
      steps,
    };
  }
}

async function assertEscrowContractCanPay(s) {
  const requiredEth =
    Number(s.reviewerRemainingEth || 0) +
    Number(s.journalRemainingEth || 0) +
    Number(s.arRemainingEth || 0);

  if (requiredEth <= 0) {
    return { ok: true, skipped: true };
  }

  if (!ESCROW_CONTRACT_ADDRESS) {
    throw new Error("ESCROW_CONTRACT_ADDRESS_missing");
  }

  const contractBalanceWei = await escrowProvider.getBalance(
    ESCROW_CONTRACT_ADDRESS
  );

  const contractBalanceEth = Number(ethers.formatEther(contractBalanceWei));

  if (contractBalanceEth + 1e-12 < requiredEth) {
    throw new Error(
      `escrow_contract_insufficient_balance: balance=${contractBalanceEth}, required=${requiredEth}`
    );
  }

  return {
    ok: true,
    contractBalanceEth,
    requiredEth,
  };
}

async function payReviewerSettlement(s) {
  if (Number(s.reviewerRemainingEth || 0) <= 1e-12) {
    return { ok: true, skipped: true, reason: "reviewer_already_paid" };
  }

  const receipt = await releaseFromAuthorAndWait({
    authorWallet: s.authorWallet,
    toWallet: s.reviewerWallet,
    amountEth: s.reviewerRemainingEth,
    reason: `reviewer_payment_contract_${s.contractId}`,
  });

  await recordEscrowSettlementTransaction({
    settlement: s,
    txType: "reviewer_payment",
    toWallet: s.reviewerWallet,
    amountEth: s.reviewerRemainingEth,
    receipt,
  });

  await q(
    `
    UPDATE author_reviewer_contracts
    SET
      reviewer_paid_eth = reviewer_paid_eth + ?,
      settlement_status = 'reviewer_paid',
      settlement_last_error = NULL,
      updated_at = NOW()
    WHERE id = ?
    `,
    [s.reviewerRemainingEth, s.contractId]
  );

  return { ok: true, txHash: receipt.hash };
}

async function payJournalSettlement(s) {
  if (Number(s.journalRemainingEth || 0) <= 1e-12) {
    return { ok: true, skipped: true, reason: "journal_already_paid" };
  }

  const receipt = await releaseFromAuthorAndWait({
    authorWallet: s.authorWallet,
    toWallet: s.journalWallet,
    amountEth: s.journalRemainingEth,
    reason: `journal_payment_contract_${s.contractId}`,
  });

  await recordEscrowSettlementTransaction({
    settlement: s,
    txType: "journal_payment",
    toWallet: s.journalWallet,
    amountEth: s.journalRemainingEth,
    receipt,
  });

  await q(
    `
    UPDATE author_reviewer_contracts
    SET
      journal_paid_eth = journal_paid_eth + ?,
      settlement_status = 'journal_paid',
      settlement_last_error = NULL,
      updated_at = NOW()
    WHERE id = ?
    `,
    [s.journalRemainingEth, s.contractId]
  );

  return { ok: true, txHash: receipt.hash };
}

async function payARSettlement(s) {
  if (Number(s.arRemainingEth || 0) <= 1e-12) {
    return { ok: true, skipped: true, reason: "ar_already_paid" };
  }

  const receipt = await releaseFromAuthorAndWait({
    authorWallet: s.authorWallet,
    toWallet: s.arWallet,
    amountEth: s.arRemainingEth,
    reason: `ar_fee_contract_${s.contractId}`,
  });

  await recordEscrowSettlementTransaction({
    settlement: s,
    txType: "ar_payment",
    toWallet: s.arWallet,
    amountEth: s.arRemainingEth,
    receipt,
  });

  await q(
    `
    UPDATE author_reviewer_contracts
    SET
      ar_paid_eth = ar_paid_eth + ?,
      settlement_status = 'ar_paid',
      settlement_last_error = NULL,
      updated_at = NOW()
    WHERE id = ?
    `,
    [s.arRemainingEth, s.contractId]
  );

  return { ok: true, txHash: receipt.hash };
}

async function releaseFromAuthorAndWait({ authorWallet, toWallet, amountEth, reason }) {
  const amountWei = ethers.parseEther(Number(amountEth).toFixed(18));

  const tx = await escrowContract.releaseFromAuthor(
    authorWallet,
    toWallet,
    amountWei,
    reason
  );

  const receipt = await tx.wait();

  if (!receipt || receipt.status !== 1) {
    throw new Error(`blockchain_transfer_failed:${tx.hash}`);
  }

  return {
    hash: tx.hash,
    gasUsed: receipt.gasUsed?.toString?.() || null,
    gasPrice:
      receipt.gasPrice?.toString?.() ||
      receipt.effectiveGasPrice?.toString?.() ||
      null,
    raw: receipt,
  };
}

async function recordEscrowSettlementTransaction({
  settlement,
  txType,
  toWallet,
  amountEth,
  receipt,
}) {
  const latestRows = await q(
    `
    SELECT
      running_balance_eth,
      running_locked_eth,
      running_available_eth
    FROM author_escrow_transactions
    WHERE author_id = ?
    ORDER BY transaction_at DESC, id DESC
    LIMIT 1
    `,
    [settlement.authorId]
  );

  if (!latestRows.length) {
    throw new Error("escrow_ledger_missing_before_insert");
  }

  const latest = latestRows[0];
  const amount = Number(amountEth || 0);

  const gasUsed = receipt.gasUsed ? Number(receipt.gasUsed) : null;
  const gasPriceWei = receipt.gasPrice ? BigInt(receipt.gasPrice) : null;

  const gasCostEth =
    gasUsed && gasPriceWei
      ? Number(ethers.formatEther(BigInt(gasUsed) * gasPriceWei))
      : 0;

  const newRunningBalanceEth =
    Number(latest.running_balance_eth || 0) - amount;

  const newRunningLockedEth =
    Number(latest.running_locked_eth || 0) - amount;

  const newRunningAvailableEth =
    Number(latest.running_available_eth || 0);

  await q(
    `
    INSERT INTO author_escrow_transactions
      (
        author_id,
        transaction_at,
        created_by,
        transaction_type,
        source_table,
        source_id,
        debit_eth,
        credit_eth,
        gross_eth,
        gas_eth,
        lock_delta_eth,
        running_balance_eth,
        running_locked_eth,
        running_available_eth,
        notes,
        tx_hash,
        wallet_address
      )
    VALUES
      (
        ?,
        NOW(),
        'system',
        ?,
        'author_reviewer_contracts',
        ?,
        ?,
        0,
        ?,
        ?,
        ?,
        ?,
        ?,
        ?,
        ?,
        ?,
        ?
      )
    `,
    [
      settlement.authorId,
      txType,
      settlement.contractId,
      amount,
      amount,
      gasCostEth,
      -amount,
      newRunningBalanceEth,
      newRunningLockedEth,
      newRunningAvailableEth,
      `${txType} for published contract ${settlement.contractId}`,
      receipt.hash,
      toWallet,
    ]
  );

  return {
    ok: true,
    txHash: receipt.hash,
    amountEth: amount,
    gasCostEth,
  };
}

async function completeContractSettlement(contractId) {
  const s = await calculatePublishedContractSettlement(contractId);

  if (
    Number(s.reviewerRemainingEth || 0) > 1e-12 ||
    Number(s.journalRemainingEth || 0) > 1e-12 ||
    Number(s.arRemainingEth || 0) > 1e-12
  ) {
    throw new Error("settlement_not_fully_paid");
  }

  await q(
    `
    UPDATE author_reviewer_contracts
    SET
      contract_status = 'fulfilled',
      settlement_status = 'completed',
      fulfilled_at = NOW(),
      settlement_last_error = NULL,
      updated_at = NOW()
    WHERE id = ?
    `,
    [contractId]
  );

  await q(
    `
    DELETE FROM author_reviewer_blacklist
    WHERE author_id = ?
      AND reviewer_id = ?
    `,
    [s.authorId, s.reviewerId]
  );

  await q(
    `
    UPDATE reviewer_journal_blacklist
    SET
      status = 'completed',
      updated_at = NOW()
    WHERE reviewer_id = ?
      AND journal_id = ?
      AND status = 'active'
    `,
    [s.reviewerId, s.journalId]
  );

  return { ok: true };
}

async function emailSettlementNotices(s) {
  const recipients = [
    {
      email: s.reviewerEmail,
      role: "Reviewer",
    },
    {
      email: s.authorEmail,
      role: "Author",
    },
    {
      email: s.journalContactEmail,
      role: "Journal",
    },
  ].filter((r) => r.email);

  const results = [];

  for (const r of recipients) {
    try {
      await sendMail({
        to: r.email,
        subject: "Alexandria Review contract settlement completed",
        text: `
Hello,

The Alexandria Review contract for the published article has been completed and settlement has been processed.

Please check your wallet for the settlement transaction.

Thank you,
Alexandria Review
        `.trim(),
      });

      results.push({ email: r.email, role: r.role, ok: true });
    } catch (err) {
      results.push({
        email: r.email,
        role: r.role,
        ok: false,
        error: String(err.message || err),
      });
    }
  }

  return results;
}


  // Routes begin here
  // **********************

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

router.post("/reviewer/reviews/:contractId/ojs-publish", async (req, res) => {
  try {

    const contractId = Number(req.params.contractId);
    const traceId = `ojs-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const steps = [];

    console.log(`[${traceId}] starting OJS publish test`, { contractId });

    const rows = await q(
      `SELECT
   arc.id,
   arc.author_id,
   arc.submission_id,
   arc.selected_journal_id,
   a.author_email,

   r.email AS reviewer_email,
   r.nickname AS reviewer_nickname,

   j.contact_email AS journal_contact_email,
   j.publication_frequency_days,
   j.ojs_publish_mode,

   j.ojs_base_url,
   j.ojs_api_token,
   j.ojs_section_default_id,
   s.title_storage_path,
   s.abstract_storage_path,
   s.names_storage_path,
   s.paper_storage_path,
   s.paper_original_name,
   s.class_code,
   s.division_code,
   s.section_code,
   dc.name AS class_name,
   dd.name AS division_name,
   ds.name AS section_name
FROM author_reviewer_contracts arc
JOIN authors a
  ON a.id = arc.author_id
JOIN reviewers r
  ON r.id = arc.reviewer_id
JOIN journals j
  ON j.id = arc.selected_journal_id
JOIN submissions s
  ON s.id = arc.submission_id
LEFT JOIN dewey_class dc
  ON dc.code COLLATE utf8mb4_unicode_ci = s.class_code COLLATE utf8mb4_unicode_ci
LEFT JOIN dewey_division dd
  ON dd.code COLLATE utf8mb4_unicode_ci = s.division_code COLLATE utf8mb4_unicode_ci
LEFT JOIN dewey_section ds
  ON ds.code COLLATE utf8mb4_unicode_ci = s.section_code COLLATE utf8mb4_unicode_ci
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


console.log({
  author: c.author_email,
  reviewer: c.reviewer_email,
  journal: c.journal_contact_email,
  frequency: c.publication_frequency_days,
  mode: c.ojs_publish_mode
});

const deweyKeywords = [
  ...new Set(
    [
      c.class_name,
      c.division_name,
      c.section_name
    ]
      .filter(
        v =>
          v !== null &&
          v !== undefined &&
          String(v).trim() !== ""
      )
      .map(v => String(v).trim())
  )
];

console.log(`[${traceId}] DEWEY KEYWORDS`, {
  class_code: c.class_code,
  division_code: c.division_code,
  section_code: c.section_code,
  class_name: c.class_name,
  division_name: c.division_name,
  section_name: c.section_name,
  deweyKeywords,
});

const articleTitle = normalizeTitle(
  stripKnownHeading(
    pdfToText(absUploadPath(c.title_storage_path)),
    "Submission Title"
  )
);

const articleAbstract = normalizeParagraphs(
  stripKnownHeading(
    pdfToText(absUploadPath(c.abstract_storage_path)),
    "Abstract"
  )
);

if (!c.title_storage_path || !c.abstract_storage_path) {
  return res.status(400).json({
    ok: false,
    error: "missing_title_or_abstract_paths",
    title_storage_path: c.title_storage_path,
    abstract_storage_path: c.abstract_storage_path,
  });
}

console.log(`[${traceId}] ARTICLE METADATA`, {
  articleTitle,
  articleTitleLength: articleTitle.length,
  articleAbstractLength: articleAbstract.length,
});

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
      title: { en: articleTitle },
      abstract: { en: articleAbstract },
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
    title: { en: articleTitle },
    abstract: { en: articleAbstract },
    keywords: { en: deweyKeywords },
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


const submissionDir = path.dirname(absUploadPath(c.paper_storage_path));
const packagePath = path.join(submissionDir, "final-package.pdf");
const uploadFilename = "final-package.pdf";

if (!fs.existsSync(packagePath)) {
  return res.status(404).json({
    ok: false,
    error: "final_package_not_found",
    packagePath,
  });
}

const fileBytes = fs.readFileSync(packagePath);

const form = new FormData();
form.append(
  "file",
  new Blob([fileBytes], { type: "application/pdf" }),
  uploadFilename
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

const submitValidateResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/submit`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json",
      "X-HTTP-Method-Override": "PUT",
    },
    body: new URLSearchParams({
      _validateOnly: "true",
    }),
  }
);

const submitValidateText = await submitValidateResp.text();

const submitResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/submit`,
  {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
  }
);

const submitText = await submitResp.text();


const copyToCopyeditingResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/files/${articleSubmissionFileId}/copy?stageId=1`,
  {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      stageId: "1",
      toFileStage: "6",
    }),
  }
);

const copyToCopyeditingText = await copyToCopyeditingResp.text();

steps.push({
  step: "copySubmissionFileToCopyediting",
  status: copyToCopyeditingResp.status,
  ok: copyToCopyeditingResp.ok,
});

const skipReviewResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/decisions`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      decision: "17",
    }),
  }
);

const skipReviewText = await skipReviewResp.text();

steps.push({
  step: "acceptAndSkipReview",
  status: skipReviewResp.status,
  ok: skipReviewResp.ok,
});

const sendToProductionResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/decisions`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      decision: "7",
    }),
  }
);

const sendToProductionText = await sendToProductionResp.text();

steps.push({
  step: "sendToProduction",
  status: sendToProductionResp.status,
  ok: sendToProductionResp.ok,
});

const productionForm = new FormData();

productionForm.append(
  "file",
  new Blob([fileBytes], { type: "application/pdf" }),
  uploadFilename
);

productionForm.append("name[en]", "Final Article Package");
productionForm.append("genreId", "1");
productionForm.append("fileStage", "11");

const productionUploadResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/files`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
    body: productionForm,
  }
);

const productionUploadText = await productionUploadResp.text();

steps.push({
  step: "uploadProductionReadyFile",
  status: productionUploadResp.status,
  ok: productionUploadResp.ok,
});

let createGalleyJson = null;
try {
  createGalleyJson = JSON.parse(createGalleyText);
} catch {}

const galleyForm = new FormData();

galleyForm.append(
  "file",
  new Blob([fileBytes], { type: "application/pdf" }),
  uploadFilename
);

galleyForm.append("name[en]", "Final Article Package");
galleyForm.append("genreId", "1");
galleyForm.append("fileStage", "10");

const galleyUploadResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/files`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
    body: galleyForm,
  }
);

const galleyUploadText = await galleyUploadResp.text();

let galleyUploadJson = null;
try {
  galleyUploadJson = JSON.parse(galleyUploadText);
} catch {}

const galleySubmissionFileId = galleyUploadJson?.id ?? null;

steps.push({
  step: "uploadGalleyFile",
  status: galleyUploadResp.status,
  ok: galleyUploadResp.ok && !!galleySubmissionFileId,
});

const galleyInsert = await q(
  `
  INSERT INTO alexandr_journal.publication_galleys
  (
    locale,
    publication_id,
    label,
    submission_file_id,
    seq,
    remote_url,
    is_approved,
    url_path,
    doi_id
  )
  VALUES
  (
    'en',
    ?,
    'PDF',
    ?,
    0,
    NULL,
    0,
    NULL,
    NULL
  )
  `,
  [publicationId, galleySubmissionFileId]
);

const galleyId = galleyInsert.insertId;

await q(
  `
  UPDATE alexandr_journal.submission_files
  SET assoc_type = 521,
      assoc_id = ?
  WHERE submission_file_id = ?
  `,
  [galleyId, galleySubmissionFileId]
);

steps.push({
  step: "linkGalleyFile",
  status: 200,
  ok: true,
});


async function getOrCreateLatestOjsIssue(c) {
  // First try OJS API if available
  const issuesResp = await fetch(
    `${c.ojs_base_url}/api/v1/issues`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${c.ojs_api_token}`,
        Accept: "application/json",
      },
    }
  );

  const issuesText = await issuesResp.text();

  let issuesJson = null;
  try {
    issuesJson = JSON.parse(issuesText);
  } catch {}

  const items = Array.isArray(issuesJson?.items)
    ? issuesJson.items
    : Array.isArray(issuesJson)
      ? issuesJson
      : [];

  if (issuesResp.ok && items.length) {
    const sorted = [...items].sort((a, b) => {
      const ad = new Date(a.datePublished || a.dateCreated || a.lastModified || 0).getTime();
      const bd = new Date(b.datePublished || b.dateCreated || b.lastModified || 0).getTime();
      return bd - ad;
    });

    const latest = sorted[0];

    const id = Number(latest.id ?? latest.issueId);
    if (id) {
      return {
        issueId: id,
        created: false,
        source: "ojs_api",
        issue: latest,
      };
    }
  }

  // Fallback: use OJS DB directly through backend q(...)
  const issueRows = await q(
    `
    SELECT issue_id
    FROM alexandr_journal.issues
    ORDER BY
      date_published DESC,
      year DESC,
      volume DESC,
      number DESC,
      issue_id DESC
    LIMIT 1
    `
  );

  if (issueRows.length) {
    return {
      issueId: Number(issueRows[0].issue_id),
      created: false,
      source: "ojs_db",
      issue: issueRows[0],
    };
  }

  // No issue exists. Create Volume 1 Issue 1.
  const insertIssue = await q(
    `
    INSERT INTO alexandr_journal.issues
    (
      journal_id,
      volume,
      number,
      year,
      published,
      current,
      date_published,
      date_notified,
      last_modified,
      access_status,
      open_access_date,
      show_volume,
      show_number,
      show_year,
      show_title,
      style_file_name,
      original_style_file_name,
      url_path,
      doi_id
    )
    VALUES
    (
      1,
      1,
      1,
      YEAR(CURDATE()),
      1,
      1,
      CURDATE(),
      NULL,
      NOW(),
      0,
      NULL,
      1,
      1,
      1,
      1,
      NULL,
      NULL,
      NULL,
      NULL
    )
    `
  );

  const issueId = insertIssue.insertId;

  await q(
    `
    INSERT INTO alexandr_journal.issue_settings
    (issue_id, locale, setting_name, setting_value)
    VALUES
      (?, 'en', 'title', ?),
      (?, 'en', 'description', '')
    `,
    [
      issueId,
      `Volume 1 Issue 1`,
      issueId,
    ]
  );

  return {
    issueId,
    created: true,
    source: "ojs_db_created",
    issue: {
      issue_id: issueId,
    },
  };
}

const issueInfo = await getOrCreateLatestOjsIssue(c);
const issueId = issueInfo.issueId;

steps.push({
  step: "getOrCreateIssue",
  status: 200,
  ok: !!issueId,
});

const scheduleResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/publications/${publicationId}`,
  {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      issueId: String(issueId),
    }),
  }
);

const scheduleText = await scheduleResp.text();

steps.push({
  step: "scheduleForPublication",
  status: scheduleResp.status,
  ok: scheduleResp.ok,
});

const publishResp = await fetch(
  `${c.ojs_base_url}/api/v1/submissions/${submissionId}/publications/${publicationId}/publish`,
  {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${c.ojs_api_token}`,
      Accept: "application/json",
    },
  }
);

const publishText = await publishResp.text();

let publishJson = null;
try {
  publishJson = JSON.parse(publishText);
} catch {}

const actuallyPublished =
  publishResp.ok &&
  Number(publishJson?.status) === 3 &&
  !!publishJson?.datePublished &&
  !!publishJson?.issueId;

steps.push({
  step: "publishPublication",
  status: publishResp.status,
  ok: actuallyPublished,
});

console.log("[publish]", {
  author: c.author_email,
  reviewer: c.reviewer_email,
  journal: c.journal_contact_email,
  frequencyDays: c.publication_frequency_days,
  publishMode: c.ojs_publish_mode,
});


const issuePublished = !!issueInfo?.issue?.published;
const frequencyDays = Number(c.publication_frequency_days ?? 0);
const emailResults = [];
const noticeRecipients = [
  c.author_email,
  c.reviewer_email,
  c.journal_contact_email,
].filter(Boolean);

if (actuallyPublished) {
  // publish now, verify status 3, then release payment
  steps.push({
    step: "publicationConfirmed",
    status: 200,
    ok: true,
  });


  const contractId = Number(c.contract_id || c.id || c.author_reviewer_contract_id);

  if (!Number.isInteger(contractId) || contractId <= 0) {
    throw new Error("contract_id_missing_for_settlement");
  }

  const settlement = await settlePublishedContract(contractId);

  if (!settlement.ok) {
    throw new Error(
      `publication_settlement_failed: ${JSON.stringify(settlement)}`
    );
  }

  await q(
    `UPDATE submissions
     SET status = 'published',
         published_at = ?
     WHERE id = ?`,
    [
      new Date(publishJson.datePublished)
        .toISOString()
        .slice(0, 19)
        .replace("T", " "),
      c.submission_id
    ]
  );

  steps.push({
    step: "calculatePublishedContractSettlement",
    status: 200,
    ok: true,
    settlement,
  });



  // Next:
  // await completePublishedContractSettlement({
  //   contractId,
  //   publicationId,
  //   publicationUrl: publishJson?.urlPublished || null,
  // });

} else if (frequencyDays === 0) {
  // continuous journal failed to publish immediately
  // insert pending_publications status = continuous_warning
  // cure_deadline = NOW + 7 days
  // notify author/reviewer/journal
  // do NOT publish, do NOT pay

  await q(
    `
    INSERT INTO pending_publications
    (
      contract_id,
      journal_id,
      submission_id,
      publication_id,
      ojs_issue_id,
      publication_frequency_days,
      status,
      expected_publish_by,
      warning_sent_at,
      cure_deadline,
      published_at
    )
    VALUES
    (
      ?, ?, ?, ?, ?,
      0,
      'continuous_warning',
      NULL,
      NOW(),
      DATE_ADD(NOW(), INTERVAL 7 DAY),
      NULL
    )
    ON DUPLICATE KEY UPDATE
      journal_id = VALUES(journal_id),
      submission_id = VALUES(submission_id),
      publication_id = VALUES(publication_id),
      ojs_issue_id = VALUES(ojs_issue_id),
      publication_frequency_days = 0,
      status = 'continuous_warning',
      expected_publish_by = NULL,
      warning_sent_at = NOW(),
      cure_deadline = DATE_ADD(NOW(), INTERVAL 7 DAY),
      published_at = NULL,
      updated_at = NOW()
    `,
    [
      contractId,
      c.selected_journal_id,
      submissionId,
      publicationId,
      issueId || issueInfo?.issueId || null,
    ]
  );

  steps.push({
    step: "pendingPublicationContinuousWarning",
    status: 200,
    ok: true,
  });

  const continuousWarningSubject =
    "Alexandria Review – Publication confirmation required";

  const continuousWarningBodyLines = [
    "Hello,",
    "",
    "The article has completed the Alexandria Review workflow and has been uploaded to the selected journal.",
    "",
    `Article: ${articleTitle}`,
    `Journal: ${c.journal_name || "the selected journal"}`,
    "",
    "The journal is configured for continuous publication. Alexandria Review expected the article to be published immediately after acceptance.",
    "",
    "Publication could not be confirmed.",
    "",
    "This may indicate a temporary journal outage, configuration problem, publication delay, or other operational issue.",
    "",
    "Alexandria Review has opened a 7-day cure period and will continue monitoring publication status.",
    "",
    "Funds remain securely held in escrow. Reviewer compensation and journal compensation will not be released until publication is confirmed or the matter is otherwise resolved under Alexandria Review policy.",
    "",
    "If publication is confirmed within the cure period, compensation will proceed according to the normal publication workflow.",
    "",
    "If publication is not confirmed within the cure period, Alexandria Review will initiate its publication resolution process and contact all parties regarding available options.",
    "",
    "Thank you,",
    "Alexandria Review",
  ];

  for (const to of noticeRecipients) {
    try {
      const mailResult = await sendMail(
        to,
        continuousWarningSubject,
        continuousWarningBodyLines.join("\n")
      );

      emailResults.push({
        to,
        ok: true,
        type: "continuous_warning",
        result: mailResult || null,
      });
    } catch (e) {
      emailResults.push({
        to,
        ok: false,
        type: "continuous_warning",
        error: String(e?.message || e),
      });
    }
  }

  steps.push({
    step: "notifyContinuousWarning",
    status: 200,
    ok:
      noticeRecipients.length > 0 &&
      emailResults
        .filter((r) => r.type === "continuous_warning")
        .every((r) => r.ok),
  });

} else {
  // Issue-based journal: article has been accepted and scheduled,
  // but the issue itself has not yet been published.

  await q(
    `
    INSERT INTO pending_publications
    (
      contract_id,
      journal_id,
      submission_id,
      publication_id,
      ojs_issue_id,
      publication_frequency_days,
      status,
      expected_publish_by,
      warning_sent_at,
      cure_deadline,
      published_at
    )
    VALUES
    (
      ?, ?, ?, ?, ?, ?,
      'future_issue_waiting',
      DATE_ADD(NOW(), INTERVAL ? DAY),
      NOW(),
      NULL,
      NULL
    )
    ON DUPLICATE KEY UPDATE
      journal_id = VALUES(journal_id),
      submission_id = VALUES(submission_id),
      publication_id = VALUES(publication_id),
      ojs_issue_id = VALUES(ojs_issue_id),
      publication_frequency_days = VALUES(publication_frequency_days),
      status = 'future_issue_waiting',
      expected_publish_by = VALUES(expected_publish_by),
      warning_sent_at = NOW(),
      cure_deadline = NULL,
      published_at = NULL,
      updated_at = NOW()
    `,
    [
      contractId,
      c.selected_journal_id,
      submissionId,
      publicationId,
      issueId,
      frequencyDays,
      frequencyDays,
    ]
  );

  steps.push({
    step: "pendingPublicationFutureIssue",
    status: 200,
    ok: true,
  });

  // Later: send notification emails here.

const futureIssueSubject =
  "Alexandria Review – Article scheduled for future publication";

const futureIssueBodyLines = [
  `Hello,`,
  ``,
  `The article has completed the Alexandria Review workflow and has been uploaded to the journal.`,
  ``,
  `Article: ${articleTitle}`,
  `Journal: ${c.journal_name || "the selected journal"}`,
  ``,
  `Status:`,
  `The article has been accepted and scheduled for publication in a future issue.`,
  ``,
  `Expected publication window: ${frequencyDays} days.`,
  ``,
  `Funds remain securely held in escrow. Reviewer compensation and journal compensation will not be released until Alexandria Review confirms that the article has actually been published.`,
  ``,
  `Alexandria Review will monitor the journal for publication. If the journal does not publish within the expected publication window, Alexandria Review will open a pending-publication review and notify the author, reviewer, and journal of the available resolution options.`,
  ``,
  `Thank you,`,
  `Alexandria Review`,
];

for (const to of noticeRecipients) {
  try {
    const mailResult = await sendMail(
      to,
      futureIssueSubject,
      futureIssueBodyLines.join("\n")
    );

    console.log("[future-issue-email]", {
      to,
      subject: futureIssueSubject,
      bodyLines: futureIssueBodyLines.length,
    });


    emailResults.push({
      to,
      ok: true,
      result: mailResult || null,
    });
  } catch (e) {
    emailResults.push({
      to,
      ok: false,
      error: String(e?.message || e),
    });
  }
}

steps.push({
  step: "notifyFutureIssuePending",
  status: 200,
  ok: emailResults.length > 0 && emailResults.every(r => r.ok),
});

}

return res.json({
  ok: submitResp.ok,
  traceId,
  submissionId,
  publicationId,
  articleSubmissionFileId,
  submitValidateStatus: submitValidateResp.status,
  submitValidateResponse: submitValidateText,
  submitStatus: submitResp.status,
  submitResponse: submitText,
  copyToCopyeditingStatus: copyToCopyeditingResp.status,
  copyToCopyeditingResponse: copyToCopyeditingText,
  skipReviewStatus: skipReviewResp.status,
  skipReviewResponse: skipReviewText,
  sendToProductionStatus: sendToProductionResp.status,
  sendToProductionResponse: sendToProductionText,
  productionUploadStatus: productionUploadResp.status,
  productionUploadResponse: productionUploadText,
  galleyUploadStatus: galleyUploadResp.status,
  galleyUploadResponse: galleyUploadText,
  galleySubmissionFileId,
  galleyId,
  scheduleStatus: scheduleResp.status,
  scheduleResponse: scheduleText,
  publishStatus: publishResp.status,
  publishResponse: publishText,
  actuallyPublished,
  issueInfo,
  emailResults,
  noticeRecipients,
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
