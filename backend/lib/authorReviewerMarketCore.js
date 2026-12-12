import {
    createAuthorProposalSnapshot
} from './services/author-proposal-snapshot.js';

import {
    ethToWei
} from './settlement/amounts.js';

import {
    loadReviewerCoverage
} from './services/reviewer-market-eligibility.js';

import {
    loadEligibleJournalRelationships
} from './services/author-journal-eligibility.js';

// backend/lib/authorReviewerMarketCore.js
import crypto from "crypto";
import {
    submissionTitleForNotification
} from './publication/metadata.js';

function getQ(db) {
  return (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );
}

function normStr(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function askMatchesBid(ask, bid) {
  const classA = normStr(ask.class_code);
  const classB = normStr(bid.class_code);
  if (!classA || !classB || classA !== classB) return false;

  const divA = normStr(ask.division_code);
  const divB = normStr(bid.division_code);
  if (!divA || !divB || divA !== divB) return false;

  const bidSection = normStr(bid.section_code);
  const askSections = [
    ask.section_code1,
    ask.section_code2,
    ask.section_code3,
    ask.section_code4,
    ask.section_code5,
  ]
    .map(normStr)
    .filter(Boolean);

  if (!askSections.length) return true;
  if (!bidSection) return false;

  return askSections.includes(bidSection);
}

function token() {
  return crypto.randomBytes(32).toString("hex");
}

async function loadOpenAuthorBids(q) {
  return q(
    `
    SELECT
      arb.id AS bid_id,
      arb.author_id,
      arb.submission_id,
      arb.bid_eth,
      arb.max_gas_price_gwei,
      arb.class_code,
      arb.division_code,
      arb.section_code,
      s.paper_original_name AS submission_name,
      s.abstract_original_name AS abstract_name
      FROM author_reviewer_bids arb
      JOIN submissions s ON s.id = arb.submission_id
    WHERE NOT EXISTS (
      SELECT 1
      FROM author_reviewer_blacklist x
      WHERE x.author_id = arb.author_id
        AND x.submission_id = arb.submission_id
        AND x.status IN ('pending', 'A_accepted', 'R_accepted', 'active')
    )
    ORDER BY arb.bid_eth DESC, arb.created_at ASC, arb.id ASC
    `
  );
}

async function loadOpenReviewerAsks(q) {
  return q(
    `
    SELECT
      raa.id AS ask_id,
      raa.reviewer_id,
      raa.starting_ask_eth,
      raa.max_gas_price_gwei,
      raa.turnaround_days,
      raa.max_revisions,
      raa.class_code,
      raa.division_code,
      raa.section_code1,
      raa.section_code2,
      raa.section_code3,
      raa.section_code4,
      raa.section_code5,
      r.nickname,
      r.email,
      r.orcid_id
    FROM reviewer_author_asks raa
    JOIN reviewers r ON r.id = raa.reviewer_id
    WHERE r.is_active = 1
      AND NOT EXISTS (
      SELECT 1
      FROM author_reviewer_blacklist x
      WHERE x.reviewer_id = raa.reviewer_id
        AND x.status IN ('pending', 'A_accepted', 'R_accepted', 'active')
    )
    ORDER BY raa.starting_ask_eth ASC, raa.created_at ASC, raa.id ASC
    `
  );
}

async function pairExists(q, authorId, reviewerId, submissionId) {
  const rows = await q(
    `
    SELECT id
    FROM author_reviewer_blacklist
    WHERE author_id = ?
      AND reviewer_id = ?
      AND submission_id = ?
    LIMIT 1
    `,
    [authorId, reviewerId, submissionId]
  );

  return rows.length > 0;
}

async function createPendingProposal(
    q, bid, ask, snapshot
) {
  const authorAcceptToken = token();
  const authorRejectToken = token();
  const reviewerAcceptToken = token();
  const reviewerRejectToken = token();

  const result = await q(
    `
    INSERT INTO author_reviewer_blacklist
      (
        author_id,
        reviewer_id,
        submission_id,
        agreed_eth,
        proposal_snapshot_json,
        status,
        status_reason,
        is_permanent,
        proposal_expires_at,
        created_by,
        author_accept_token,
        author_reject_token,
        reviewer_accept_token,
        reviewer_reject_token,
        created_at,
        last_status_at
      )
    VALUES
      (?, ?, ?, ?, ?, 'pending', 'market_match', 0, DATE_ADD(NOW(), INTERVAL 48 HOUR), 'system',
       ?, ?, ?, ?, NOW(), NOW())
    `,
    [
      bid.author_id,
      ask.reviewer_id,
      bid.submission_id,
      ask.starting_ask_eth,
      JSON.stringify(snapshot),
      authorAcceptToken,
      authorRejectToken,
      reviewerAcceptToken,
      reviewerRejectToken,
    ]
  );

  if (result.affectedRows !== 1 || !result.insertId) {
    throw new Error('author_proposal_insert_failed');
  }

  return {
    id: result.insertId,
    authorAcceptToken,
    authorRejectToken,
    reviewerAcceptToken,
    reviewerRejectToken,
  };
}

async function sendProposalEmails(q, deps, proposal, bid, ask) {
  const { sendMail, BASE_URL } = deps || {};
  if (typeof sendMail !== "function") return;

  const apiBase =
    process.env.API_BASE_URL || "https://ar-api.alexandriareview.org";

  const authorRows = await q(
    `
    SELECT orcid_id, wallet, author_email
    FROM authors
    WHERE id = ?
    LIMIT 1
    `,
    [bid.author_id]
  );

  const author = authorRows[0] || {};

  const terms = ask;

  const statsRows = await q(
    `
    SELECT
      COUNT(*) AS total_reviews,
      SUM(CASE WHEN review_outcome = 'acceptable' THEN 1 ELSE 0 END) AS acceptable_reviews,
      SUM(CASE WHEN review_outcome = 'unacceptable' THEN 1 ELSE 0 END) AS unacceptable_reviews
    FROM author_reviewer_contracts
    WHERE reviewer_id = ?
      AND contract_status = 'fulfilled'
    `,
    [ask.reviewer_id]
  );

  const journalNames = (
    proposal.eligibleJournals || []
  ).map(row => row.name).filter(Boolean);

  const stats = statsRows[0] || {};

  const authorEmail = author.author_email || null;

  const reviewerEmail = ask.email || null;

const authorAcceptUrl = `${apiBase}/api/proposals/author-reviewer/author/accept?token=${proposal.authorAcceptToken}`;
const authorRejectUrl = `${apiBase}/api/proposals/author-reviewer/author/reject?token=${proposal.authorRejectToken}`;
const reviewerAcceptUrl = `${apiBase}/api/proposals/author-reviewer/reviewer/accept?token=${proposal.reviewerAcceptToken}`;
const reviewerRejectUrl = `${apiBase}/api/proposals/author-reviewer/reviewer/reject?token=${proposal.reviewerRejectToken}`;

const reviewerAbstractUrl = `${apiBase}/api/proposals/author-reviewer/reviewer/abstract?token=${proposal.reviewerAcceptToken}`;

const agreedEth = String(ask.starting_ask_eth);

  const classification = [
    bid.class_code,
    bid.division_code,
    bid.section_code
  ].map(normStr).filter(Boolean).join(" / ");

  const journalLines = journalNames.length
    ? journalNames.map(name => `  • ${name}`)
    : ["  No compatible journal found"];

  const proposalPolicy = [
    "Proposal decision:",
    "",
    "Both parties have 48 hours from proposal creation to accept or reject this proposal.",
    "",
    "- Both parties must accept before the review contract can become active.",
    "- If either party rejects, this author-reviewer-submission combination will be permanently blacklisted.",
    "- If the proposal expires before both parties accept, the contract cannot become active.",
    "",
    "Please record your decision using the links below:"
  ];

  if (reviewerEmail) {
    const manuscriptTitle = submissionTitleForNotification(
        bid.title_storage_path
    );

    await sendMail(
      reviewerEmail,
      "Alexandria Review – Review proposal available",
      [
        "A compatible author bid has matched your reviewer ask.",
        "",
        "Proposed contract:",
        "",
        `  • Submission: ${bid.submission_name || "Untitled submission"}`,
        `  • Title: ${manuscriptTitle}`,
        `  • Classification: ${classification || "Not recorded"}`,
        `  • Agreed amount: ${agreedEth} ETH`,
        `  • Turnaround period: ${terms.turnaround_days ?? "N/A"} days`,
        `  • Maximum revisions: ${terms.max_revisions ?? "N/A"}`,
        "",
        "Compatible journals:",
        "",
        ...journalLines,
        "",
        "Submission abstract:",
        "",
        `Abstract file: ${bid.abstract_name || "No abstract file available."}`,
        "",
        "View abstract:",
        reviewerAbstractUrl,
        "",
        ...proposalPolicy,
        "",
        "ACCEPT:",
        reviewerAcceptUrl,
        "",
        "REJECT:",
        reviewerRejectUrl,
        "",
        "Sincerely,",
        "Alexandria Review",
      ].join("\n")
    );
  }

  if (authorEmail) {
    await sendMail(
      authorEmail,
      "Alexandria Review – Reviewer proposal available",
      [
        "A compatible reviewer ask has matched your author bid.",
        "",
        "Proposed contract:",
        "",
        `  • Submission: ${bid.submission_name || "Untitled submission"}`,
        `  • Classification: ${classification || "Not recorded"}`,
        `  • Reviewer: ${ask.nickname || "Reviewer"}`,
        `  • Agreed amount: ${agreedEth} ETH`,
        `  • Turnaround period: ${terms.turnaround_days ?? "N/A"} days`,
        `  • Maximum revisions: ${terms.max_revisions ?? "N/A"}`,
        "",
        "Compatible journals:",
        "",
        ...journalLines,
        "",
        "Reviewer performance:",
        "",
        `  • Total completed reviews: ${stats.total_reviews || 0}`,
        `  • Acceptable reviews: ${stats.acceptable_reviews || 0}`,
        `  • Unacceptable reviews: ${stats.unacceptable_reviews || 0}`,
        "",
        ...proposalPolicy,
        "",
        "ACCEPT:",
        authorAcceptUrl,
        "",
        "REJECT:",
        authorRejectUrl,
        "",
        "Sincerely,",
        "Alexandria Review",
      ].join("\n")
    );
  }
}

async function reviewerHasActiveJournalContract(
    q, reviewerId, authorId, submissionId
) {
    const rows = await loadEligibleJournalRelationships(
        q, reviewerId, authorId, submissionId
    );

    return rows.length > 0;
}

async function findBestMatch(q) {
  const bids = await loadOpenAuthorBids(q);
  const asks = await loadOpenReviewerAsks(q);

  for (const bid of bids) {
    for (const ask of asks) {
      if (!pricesCross(bid, ask)) continue;

      if (!askMatchesBid(ask, bid)) continue;

      const exists = await pairExists(
        q,
        bid.author_id,
        ask.reviewer_id,
        bid.submission_id
      );
      if (exists) continue;

      const hasJournalContract = await reviewerHasActiveJournalContract(
        q,
        ask.reviewer_id,
        bid.author_id,
        bid.submission_id
      );
      if (!hasJournalContract) continue;

      return { bid, ask };
    }
  }

  return null;
}

export function pricesCross(bid, ask) {
  try {
    const bidWei = ethToWei(String(bid.bid_eth));
    const askWei = ethToWei(String(ask.starting_ask_eth));

    return askWei > 0n && bidWei >= askWei;
  } catch {
    return false;
  }
}

export async function commitAuthorMarketMatch(pool, match) {
  const conn = await pool.getConnection();

  const q = async (sql, params = []) => {
    const [rows] = await conn.query(sql, params);
    return rows;
  };

  let open = false;
  let committing = false;
  let destroyed = false;

  async function skip() {
    await conn.rollback();
    open = false;
    return null;
  }

  try {
    await conn.beginTransaction();
    open = true;

    // Global lock order: author, reviewer, market orders.
    const authors = await q(
      `SELECT id FROM authors
       WHERE id = ? FOR UPDATE`,
      [match.bid.author_id]
    );

    if (authors.length !== 1) return await skip();

    const reviewers = await q(
      `SELECT id, nickname, email, orcid_id
       FROM reviewers
       WHERE id = ? AND is_active = 1
       FOR UPDATE`,
      [match.ask.reviewer_id]
    );

    if (reviewers.length !== 1) return await skip();

    const bids = await q(
      `SELECT arb.*, arb.id AS bid_id,
              s.paper_original_name AS submission_name,
              s.abstract_original_name AS abstract_name,
              s.title_storage_path,
              s.class_code AS actual_class_code,
              s.division_code AS actual_division_code,
              s.section_code AS actual_section_code
       FROM author_reviewer_bids arb
       JOIN submissions s
         ON s.id = arb.submission_id
        AND s.author_id = arb.author_id
       WHERE arb.id = ?
         AND arb.author_id = ?
         AND arb.submission_id = ?
       FOR UPDATE`,
      [
        match.bid.bid_id,
        match.bid.author_id,
        match.bid.submission_id
      ]
    );

    const asks = await q(
      `SELECT *, id AS ask_id
       FROM reviewer_author_asks
       WHERE id = ? AND reviewer_id = ?
       FOR UPDATE`,
      [match.ask.ask_id, match.ask.reviewer_id]
    );

    if (bids.length !== 1 || asks.length !== 1) {
      return await skip();
    }

    const bid = bids[0];

    const ask = {
      ...asks[0],
      nickname: reviewers[0].nickname,
      email: reviewers[0].email,
      orcid_id: reviewers[0].orcid_id
    };

    for (const field of [
      'class_code', 'division_code', 'section_code'
    ]) {
      if (
        normStr(bid[field]) !==
        normStr(bid['actual_' + field])
      ) {
        return await skip();
      }
    }

    if (!pricesCross(bid, ask) ||
        !askMatchesBid(ask, bid)) {
      return await skip();
    }

    const engagements = await q(
      `SELECT id
       FROM author_reviewer_blacklist
       WHERE status IN (
         'pending', 'A_accepted', 'R_accepted', 'active'
       )
       AND (author_id = ? OR reviewer_id = ?)
       FOR UPDATE`,
      [bid.author_id, ask.reviewer_id]
    );

    if (engagements.length) return await skip();

    const contracts = await q(
      `SELECT id
       FROM author_reviewer_contracts
       WHERE contract_status = 'active'
         AND (author_id = ? OR reviewer_id = ?)
       FOR UPDATE`,
      [bid.author_id, ask.reviewer_id]
    );

    if (contracts.length) return await skip();

    if (await pairExists(
      q, bid.author_id, ask.reviewer_id, bid.submission_id
    )) {
      return await skip();
    }

    const coverage = await loadReviewerCoverage(
      q, ask.reviewer_id, ask, { lock: true }
    );

    if (!coverage.eligible) return await skip();

    const eligibleJournals =
      await loadEligibleJournalRelationships(
        q,
        ask.reviewer_id,
        bid.author_id,
        bid.submission_id,
        { lock: true }
      );

    if (!eligibleJournals.length) return await skip();

    const snapshot = createAuthorProposalSnapshot(
      bid, ask, eligibleJournals
    );

    const proposal = await createPendingProposal(
      q, bid, ask, snapshot
    );

    const removedBid = await q(
      `DELETE FROM author_reviewer_bids
       WHERE id = ? AND author_id = ?`,
      [bid.bid_id, bid.author_id]
    );

    const removedAsk = await q(
      `DELETE FROM reviewer_author_asks
       WHERE id = ? AND reviewer_id = ?`,
      [ask.ask_id, ask.reviewer_id]
    );

    if (
      removedBid.affectedRows !== 1 ||
      removedAsk.affectedRows !== 1
    ) {
      throw new Error('author_market_order_removal_failed');
    }

    committing = true;
    await conn.commit();
    open = false;

    return {
      bid,
      ask,
      proposal: {
        ...proposal,
        eligibleJournals
      }
    };

  } catch (err) {
    if (committing || !open) {
      conn.destroy();
      destroyed = true;
    } else {
      try {
        await conn.rollback();
      } catch {
        conn.destroy();
        destroyed = true;
      }
    }

    throw err;

  } finally {
    if (!destroyed) conn.release();
  }
}

export async function runAuthorReviewerMarketMaker(db, deps = {}) {
  const q = getQ(db);
  const pool = db.promise();
  const proposals = [];

  // Bound stale-candidate retries.
  let stale = 0;

  while (stale < 3) {
    const match = await findBestMatch(q);
    if (!match) break;

    const committed = await commitAuthorMarketMatch(
      pool, match
    );

    if (!committed) {
      stale++;
      continue;
    }

    stale = 0;

    const { proposal, bid, ask } = committed;

    proposals.push({
      proposal_id: proposal.id,
      author_id: bid.author_id,
      reviewer_id: ask.reviewer_id,
      submission_id: bid.submission_id,
      agreed_eth: ask.starting_ask_eth
    });

    // Notification failures cannot undo committed matches.
    try {
      await sendProposalEmails(
        q, deps, proposal, bid, ask
      );
    } catch (err) {
      console.error(
        '[authorMarket] committed proposal notification failed',
        { proposalId: proposal.id, code: err.code }
      );
    }
  }

  return {
    ok: true,
    tradesCreated: proposals.length,
    proposals
  };
}
