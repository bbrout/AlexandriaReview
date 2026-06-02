// backend/lib/authorReviewerMarketCore.js
import crypto from "crypto";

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
  if (!bidSection) return true;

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
      s.paper_original_name AS title,
      a.abstract_original_name AS abstract_name
      FROM author_reviewer_bids arb
      JOIN submissions s ON s.id = arb.submission_id
      LEFT JOIN abstracts a ON a.submission_id = s.id
    WHERE NOT EXISTS (
      SELECT 1
      FROM author_reviewer_blacklist x
      WHERE x.author_id = arb.author_id
        AND x.submission_id = arb.submission_id
        AND x.status IN ('pending', 'A_accepted', 'R_accepted', 'active')
    )
    ORDER BY arb.bid_eth DESC, arb.created_at ASC
    `
  );
}

async function loadOpenReviewerAsks(q) {
  return q(
    `
    SELECT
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
    WHERE NOT EXISTS (
      SELECT 1
      FROM author_reviewer_blacklist x
      WHERE x.reviewer_id = raa.reviewer_id
        AND x.status IN ('pending', 'A_accepted', 'R_accepted', 'active')
    )
    ORDER BY raa.starting_ask_eth ASC, raa.created_at ASC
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

async function createPendingProposal(q, bid, ask) {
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
      (?, ?, ?, ?, 'pending', 'market_match', 0, DATE_ADD(NOW(), INTERVAL 48 HOUR), 'system',
       ?, ?, ?, ?, NOW(), NOW())
    `,
    [
      bid.author_id,
      ask.reviewer_id,
      bid.submission_id,
      ask.starting_ask_eth,
      authorAcceptToken,
      authorRejectToken,
      reviewerAcceptToken,
      reviewerRejectToken,
    ]
  );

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

  const termsRows = await q(
    `
    SELECT
      turnaround_days,
      max_revisions,
      starting_ask_eth,
      max_gas_price_gwei,
      class_code,
      division_code,
      section_code1,
      section_code2,
      section_code3,
      section_code4,
      section_code5
    FROM reviewer_author_asks
    WHERE reviewer_id = ?
    LIMIT 1
    `,
    [ask.reviewer_id]
  );

  const terms = termsRows[0] || {};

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

  const journalRows = await q(
    `
    SELECT DISTINCT j.name
    FROM author_journal_selections ajs
    JOIN reviewer_journal_contracts rjc
      ON rjc.journal_id IN (
        ajs.journal_id1,
        ajs.journal_id2,
        ajs.journal_id3
      )
    JOIN journals j
      ON j.id = rjc.journal_id
    WHERE ajs.author_id = ?
      AND ajs.submission_id = ?
      AND rjc.reviewer_id = ?
      AND rjc.contract_status = 'active'
    ORDER BY j.name ASC
    `,
    [bid.author_id, bid.submission_id, ask.reviewer_id]
  );

  const journalNames = journalRows.map((r) => r.name).filter(Boolean);

  const stats = statsRows[0] || {};

  const authorEmail = author.author_email || null;

  const reviewerEmail = ask.email || null;

const authorAcceptUrl = `${apiBase}/api/proposals/author-reviewer/author/accept?token=${proposal.authorAcceptToken}`;
const authorRejectUrl = `${apiBase}/api/proposals/author-reviewer/author/reject?token=${proposal.authorRejectToken}`;
const reviewerAcceptUrl = `${apiBase}/api/proposals/author-reviewer/reviewer/accept?token=${proposal.reviewerAcceptToken}`;
const reviewerRejectUrl = `${apiBase}/api/proposals/author-reviewer/reviewer/reject?token=${proposal.reviewerRejectToken}`;

const reviewerAbstractUrl = `${apiBase}/api/proposals/author-reviewer/reviewer/abstract?token=${proposal.reviewerAcceptToken}`;

const agreedEth = Number(ask.starting_ask_eth);

  if (reviewerEmail) {
    await sendMail(
      reviewerEmail,
      "Alexandria Review – Review proposal available",
      [
        "A compatible author bid has matched your reviewer ask.",
        "",
        `Submission title: ${bid.title || "Untitled submission"}`,
        "",
        `Abstract file: ${bid.abstract_name || "No abstract file available."}`,
        "",
        "View abstract:",
        reviewerAbstractUrl,
        "",
        `Agreed reviewer price: ${Number.isFinite(agreedEth) ? agreedEth : ask.starting_ask_eth} ETH`,
        "",
        "Accept:",
        reviewerAcceptUrl,
        "",
        "Reject:",
        reviewerRejectUrl,
        "",
        "Sincerely,",
        "Alexandria Review",
      ].join("\n")
    );
  }

  // We cannot email author yet unless author email exists somewhere.
  // Later: use ORCID email table or add author email.
  if (authorEmail) {
    await sendMail(
      authorEmail,
      "Alexandria Review – Reviewer proposal available",
      [
        "A compatible reviewer ask has matched your author bid.",
        "",
        `Reviewer: ${ask.nickname || "Reviewer"}`,
        `Agreed reviewer price: ${Number.isFinite(agreedEth) ? agreedEth : ask.starting_ask_eth} ETH`,
        "",

        "Reviewer terms:",
        `Turnaround time: ${terms.turnaround_days || ask.turnaround_days || "N/A"} days`,
        `Maximum revisions: ${terms.max_revisions || ask.max_revisions || "N/A"}`,
        "",
        "Reviewer history:",
        "",
        "Compatible journal(s):",
        ...(journalNames.length ? journalNames : ["No compatible journal found"]),
        `Total completed reviews: ${stats.total_reviews || 0}`,
        `Acceptable reviews: ${stats.acceptable_reviews || 0}`,
        `Unacceptable reviews: ${stats.unacceptable_reviews || 0}`,

        "Accept:",
        authorAcceptUrl,
        "",
        "Reject:",
        authorRejectUrl,
        "",
        "Sincerely,",
        "Alexandria Review",
      ].join("\n")
    );
  }
}

async function reviewerHasActiveJournalContract(q, reviewerId, authorId, submissionId) {
  const rows = await q(
    `
    SELECT 1
    FROM author_journal_selections ajs
    JOIN reviewer_journal_contracts rjc
      ON rjc.journal_id IN (
        ajs.journal_id1,
        ajs.journal_id2,
        ajs.journal_id3
      )
    WHERE ajs.author_id = ?
      AND ajs.submission_id = ?
      AND rjc.reviewer_id = ?
      AND rjc.contract_status = 'active'
    LIMIT 1
    `,
    [authorId, submissionId, reviewerId]
  );

  return rows.length > 0;
}

async function findBestMatch(q) {
  const bids = await loadOpenAuthorBids(q);
  const asks = await loadOpenReviewerAsks(q);

  for (const bid of bids) {
    const bidEth = Number(bid.bid_eth);
    if (!Number.isFinite(bidEth)) continue;

    for (const ask of asks) {
      const askEth = Number(ask.starting_ask_eth);
      if (!Number.isFinite(askEth)) continue;
      if (askEth > bidEth) continue;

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

export async function runAuthorReviewerMarketMaker(db, deps = {}) {
  const q = getQ(db);
  let tradesCreated = 0;
  const proposals = [];

  while (true) {
    const match = await findBestMatch(q);
    if (!match) break;

    const proposal = await createPendingProposal(q, match.bid, match.ask);

    await q(
      `DELETE FROM author_reviewer_bids
       WHERE id = ?`,
      [match.bid.bid_id]
    );

    await q(
      `DELETE FROM reviewer_author_asks
       WHERE reviewer_id = ?`,
      [match.ask.reviewer_id]
    );

    proposals.push({
      proposal_id: proposal.id,
      author_id: match.bid.author_id,
      reviewer_id: match.ask.reviewer_id,
      submission_id: match.bid.submission_id,
      agreed_eth: match.ask.starting_ask_eth,
    });

    await sendProposalEmails(q, deps, proposal, match.bid, match.ask);

    tradesCreated++;
  }

  return {
    ok: true,
    tradesCreated,
    proposals,
  };
}
