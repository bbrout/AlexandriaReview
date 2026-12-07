import { requireTrustedOrigin } from "../lib/services/wallet-authorization.js";
// backend/routes/authorMarketRoutes.js
import express from "express";
import { runAuthorReviewerMarketMaker } from "../lib/authorReviewerMarketCore.js";

export default function authorMarketRouter(db, deps = {}) {
  const { sendMail, BASE_URL } = deps;
  const router = express.Router();

  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );

  const normStr = (v) => {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s === "" ? null : s;
  };

  const extractSections = (row) => {
  const raw = [
    row.section_code1,
    row.section_code2,
    row.section_code3,
    row.section_code4,
    row.section_code5,
  ];
  const set = new Set();
  for (const v of raw) {
    const s = normStr(v);
    if (s) set.add(s);
  }
  return set;
};

function reviewerAskMatchesSubmission(reviewerAsk, submission) {
  const classR = normStr(reviewerAsk.class_code);
  const classS = normStr(submission.class_code);
  if (!classR || !classS || classR !== classS) return false;

  const divR = normStr(reviewerAsk.division_code);
  const divS = normStr(submission.division_code);
  if (!divR || !divS || divR !== divS) return false;

  const subSection = normStr(submission.section_code);

  // No submission section chosen: division-level match is enough
  if (!subSection) return true;

  const askSections = extractSections(reviewerAsk);

  // No reviewer sections means reviewer covers all sections in division
  if (askSections.size === 0) return true;

  return askSections.has(subSection);
}

async function getAuthorAvailableEth(authorId) {
  const rows = await q(
    `SELECT running_available_eth
     FROM author_escrow_transactions
     WHERE author_id = ?
     ORDER BY id DESC
     LIMIT 1`,
    [authorId]
  );

  return Number(rows?.[0]?.running_available_eth || 0);
}

async function ensureAuthorSelfReviewerBlacklist(author, submissionId = null) {
  if (!submissionId) {
    const submissions = await q(
      `SELECT id
       FROM submissions
       WHERE author_id = ?
       AND status = 'uploaded'
       LIMIT 1`,
      [author.id]
    );

    if (!submissions.length) return;
    submissionId = submissions[0].id;
  }

  const reviewers = await q(
    `SELECT id
     FROM reviewers
     WHERE
       orcid_id = ?
       OR LOWER(wallet_address) = LOWER(?)
     LIMIT 1`,
    [
      author.orcid_id || "",
      author.wallet || ""
    ]
  );

  if (!reviewers.length) return;

  const reviewer = reviewers[0];

  const existing = await q(
    `SELECT id
     FROM author_reviewer_blacklist
     WHERE author_id = ?
       AND reviewer_id = ?
       AND submission_id = ?
     LIMIT 1`,
    [author.id, reviewer.id, submissionId]
  );

  if (existing.length) return;

  await q(
    `INSERT INTO author_reviewer_blacklist
       (
         author_id,
         reviewer_id,
         submission_id,
         agreed_eth,
         status,
         status_reason,
         is_permanent,
         created_by,
         created_at,
         last_status_at
       )
     VALUES
       (?, ?, ?, NULL, 'blacklisted', ?, 1, 'system', NOW(), NOW())`,
    [
      author.id,
      reviewer.id,
      submissionId,
      "self_identity_match"
    ]
  );
}
  // GET /api/author/market/browse?class_code=500&division_code=520&section_code=523
  router.get("/market/browse", async (req, res) => {
    try {
      const class_code = String(req.query.class_code || "").trim();
      const division_code = String(req.query.division_code || "").trim();
      const section_code = String(req.query.section_code || "").trim();

      if (!class_code || !division_code) {
        return res.status(400).json({
          ok: false,
          error: "missing_required_params",
          required: ["class_code", "division_code"],
        });
      }

      // We store categories_json as JSON string like:
      // { class_code, division_code, section_codes:[...], ... }
      //
      // Match rules:
      // - Must match class_code
      // - Must match division_code
      // - If section_code provided:
      //     return contracts where section_codes includes it
      //     OR section_codes is empty (meaning "all sections")
      //
      const params = [];
      let where = `
        c.contract_status = 'active'
        AND c.categories_json IS NOT NULL
        AND JSON_TYPE(c.categories_json) = 'OBJECT'
        AND JSON_TYPE(
          JSON_EXTRACT(c.categories_json, '$.section_codes')
        ) = 'ARRAY'
        AND j.status = 'active'
        AND JSON_UNQUOTE(JSON_EXTRACT(c.categories_json, '$.class_code')) = ?
        AND JSON_UNQUOTE(JSON_EXTRACT(c.categories_json, '$.division_code')) = ?
      `;
      params.push(class_code, division_code);

      if (section_code) {
        where += `
          AND (
            JSON_CONTAINS(
              COALESCE(JSON_EXTRACT(c.categories_json, '$.section_codes'), JSON_ARRAY()),
              JSON_QUOTE(?)
            )
            OR JSON_LENGTH(COALESCE(JSON_EXTRACT(c.categories_json, '$.section_codes'), JSON_ARRAY())) = 0
          )
        `;
        params.push(section_code);
      } else {
        where += `
          AND JSON_LENGTH(
            JSON_EXTRACT(c.categories_json, '$.section_codes')
          ) = 0
        `;
      }

      // Return journals with count of distinct reviewers available under active contracts in that category
      const rows = await q(
        `
        SELECT
          j.id AS journal_id,
          j.name AS journal_name,
          j.slug,
          j.status AS journal_status,
          j.ojs_base_url,
          COUNT(DISTINCT c.reviewer_id) AS reviewer_count
        FROM reviewer_journal_contracts c
        JOIN journals j ON j.id = c.journal_id
        WHERE ${where}
        GROUP BY j.id, j.name, j.slug, j.status, j.ojs_base_url
        ORDER BY reviewer_count DESC, j.name ASC
        `,
        params
      );

      return res.json({
        ok: true,
        query: { class_code, division_code, section_code: section_code || null },
        journals: rows || [],
      });
    } catch (err) {
      console.error("[authorMarket] browse error", err);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  // GET current author bid
router.get("/reviewer-market/bid",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.query.wallet || "").trim().toLowerCase();
    if (!wallet) {
      return res.status(400).json({ ok: false, error: "wallet_required" });
    }

    const authors = await q(
      `SELECT id, wallet, orcid_id
       FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );
    if (!authors.length) {
      return res.status(404).json({ ok: false, error: "author_not_found" });
    }

    const author = authors[0];

    const rows = await q(
      `SELECT
         id,
         author_id,
         submission_id,
         bid_eth,
         max_gas_price_gwei,
         class_code,
         division_code,
         section_code,
         journal_id1,
         journal_id2,
         journal_id3,
         created_at,
         updated_at
       FROM author_reviewer_bids
       WHERE author_id = ?
       LIMIT 1`,
      [author.id]
    );

    if (!rows.length) {
      return res.json({ ok: true, inMarket: false, bid: null });
    }

    return res.json({ ok: true, inMarket: true, bid: rows[0] });
  } catch (e) {
    console.error("GET /author/reviewer-market/bid error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

// POST publish author bid from submission
router.post("/reviewer-market/bid",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.body?.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.body.wallet || "").trim().toLowerCase();
    const bidEth = Number(req.body.bid_eth);
    const maxGas = req.body.max_gas_price_gwei != null
      ? Number(req.body.max_gas_price_gwei)
      : 50.0;

    if (!wallet) {
      return res.status(400).json({ ok: false, error: "wallet_required" });
    }
    if (!Number.isFinite(bidEth) || bidEth <= 0) {
      return res.status(400).json({ ok: false, error: "invalid_bid_eth" });
    }
    if (!Number.isFinite(maxGas) || maxGas <= 0) {
      return res.status(400).json({ ok: false, error: "invalid_max_gas_price_gwei" });
    }

    const authors = await q(
      `SELECT id, wallet, orcid_id
       FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );
    if (!authors.length) {
      return res.status(404).json({ ok: false, error: "author_not_found" });
    }
    const author = authors[0];

    // Author cannot enter reviewer market while engaged/pending elsewhere
    const engagedRows = await q(
      `SELECT id, reviewer_id, submission_id, status
       FROM author_reviewer_blacklist
       WHERE author_id = ?
         AND status IN ('pending', 'A_accepted', 'R_accepted', 'active')
       LIMIT 1`,
      [author.id]
    );

    if (engagedRows.length) {
      return res.status(409).json({
        ok: false,
        error: "author_engaged",
        message:
          "You are currently engaged with a reviewer commitment and cannot enter the reviewer market until it is completed.",
        engagement: engagedRows[0],
      });
    }


    const submissions = await q(
      `SELECT
         id,
         author_id,
         class_code,
         division_code,
         section_code,
         status
       FROM submissions
       WHERE author_id = ?
       AND status = 'uploaded'
       LIMIT 1`,
      [author.id]
    );
    if (!submissions.length) {
      return res.status(404).json({ ok: false, error: "submission_not_found" });
    }

    const submission = submissions[0];

    await ensureAuthorSelfReviewerBlacklist(author, submission.id);

    // One bid per submission: replace if somehow present
    await q(`DELETE FROM author_reviewer_bids WHERE submission_id = ?`, [submission.id]);

    const availableEth = await getAuthorAvailableEth(author.id);

    if (availableEth + 1e-12 < bidEth) {
      return res.status(400).json({
        ok: false,
        error: "insufficient_available_escrow",
        available_eth: availableEth,
        required_eth: bidEth,
      });
    }

    const result = await q(
      `INSERT INTO author_reviewer_bids (
         author_id,
         submission_id,
         bid_eth,
         max_gas_price_gwei,
         class_code,
         division_code,
         section_code,
         journal_id1,
         journal_id2,
         journal_id3,
         created_at,
         updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [
        author.id,
        submission.id,
        bidEth,
        maxGas,
        submission.class_code,
        submission.division_code,
        submission.section_code || null,
        req.body.journal_id1 || null,
        req.body.journal_id2 || null,
        req.body.journal_id3 || null,
      ]
    );

    // enforce self-review blacklist
    await ensureAuthorSelfReviewerBlacklist(author, submission.id);

    const marketResult = await runAuthorReviewerMarketMaker(db, {
      sendMail,
      BASE_URL,
    });

    return res.json({
      ok: true,
      market: marketResult,
      bid_id: result.insertId,
    });
  } catch (e) {
    console.error("POST /author/reviewer-market/bid error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

// PUT update bid amount
router.put("/reviewer-market/bid",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.body?.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.body.wallet || "").trim().toLowerCase();
    const bidEth = Number(req.body.bid_eth);

    if (!wallet) {
      return res.status(400).json({ ok: false, error: "wallet_required" });
    }
    if (!Number.isFinite(bidEth) || bidEth <= 0) {
      return res.status(400).json({ ok: false, error: "invalid_bid_eth" });
    }

    const authors = await q(
      `SELECT id, orcid_id, wallet
       FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );

    if (!authors.length) {
      return res.status(404).json({ ok: false, error: "author_not_found" });
    }

    const author = authors[0];

    const existingBidRows = await q(
      `SELECT submission_id
      FROM author_reviewer_bids
      WHERE author_id = ?
      LIMIT 1`,
      [author.id]
    );

    if (!existingBidRows.length) {
      return res.status(404).json({ ok: false, error: "no_author_bid_found" });
    }

    const existingBid = existingBidRows[0];

    const availableEth = await getAuthorAvailableEth(author.id);

    if (availableEth + 1e-12 < bidEth) {
      return res.status(400).json({
        ok: false,
        error: "insufficient_available_escrow",
        available_eth: availableEth,
        required_eth: bidEth,
      });
    }

    const result = await q(
      `UPDATE author_reviewer_bids
      SET bid_eth = ?, updated_at = NOW()
      WHERE author_id = ?`,
      [bidEth, author.id]
    );

if (!result.affectedRows) {
  return res.status(404).json({ ok: false, error: "no_author_bid_found" });
}

// ensure author cannot act as reviewer in same market
await ensureAuthorSelfReviewerBlacklist(author, existingBid.submission_id);

    const marketResult = await runAuthorReviewerMarketMaker(db, {
      sendMail,
      BASE_URL,
    });

    return res.json({ ok: true,market: marketResult, bid_eth: bidEth });
  } catch (e) {
    console.error("PUT /author/reviewer-market/bid error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

// DELETE withdraw bid
router.delete("/reviewer-market/bid",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.query.wallet || "").trim().toLowerCase();
    if (!wallet) {
      return res.status(400).json({ ok: false, error: "wallet_required" });
    }

    const authors = await q(
      `SELECT id
       FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );
    if (!authors.length) {
      return res.status(404).json({ ok: false, error: "author_not_found" });
    }
    const author = authors[0];

    const result = await q(
      `DELETE FROM author_reviewer_bids
       WHERE author_id = ?`,
      [author.id]
    );

    if (!result.affectedRows) {
      return res.status(404).json({ ok: false, error: "no_author_bid_found" });
    }

    await ensureAuthorSelfReviewerBlacklist(author, submissionId);

    const marketResult = await runAuthorReviewerMarketMaker(db, {
      sendMail,
      BASE_URL,
    });


    return res.json({ ok: true, market: marketResult, message: "Bid withdrawn." });
  } catch (e) {
    console.error("DELETE /author/reviewer-market/bid error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

// GET market view for author side
router.get("/reviewer-market/view",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.query.wallet || "").trim().toLowerCase();
    if (!wallet) {
      return res.status(400).json({ ok: false, error: "wallet_required" });
    }

    const authors = await q(
      `SELECT id
       FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );
    if (!authors.length) {
      return res.status(404).json({ ok: false, error: "author_not_found" });
    }
    const author = authors[0];

    const submissions = await q(
      `SELECT
         id,
         author_id,
         class_code,
         division_code,
         section_code,
         status
       FROM submissions
       WHERE author_id = ?
       AND status = 'uploaded'
       LIMIT 1`,
      [author.id]
    );
    if (!submissions.length) {
      return res.status(404).json({ ok: false, error: "submission_not_found" });
    }
    const submission = submissions[0];

    const bidRows = await q(
      `SELECT
         author_id,
         submission_id,
         bid_eth,
         max_gas_price_gwei,
         class_code,
         division_code,
         section_code,
         journal_id1,
         journal_id2,
         journal_id3,
         created_at
       FROM author_reviewer_bids
       WHERE author_id = ?
       LIMIT 1`,
      [author.id]
    );

    const actorBid = bidRows[0] || null;
    const actorInMarket = !!actorBid;

const selectionRows = await q(
  `SELECT journal_id1, journal_id2, journal_id3
   FROM author_journal_selections
   WHERE author_id = ?
     AND submission_id = ?
   LIMIT 1`,
  [author.id, submission.id]
);

const selection = selectionRows[0] || {};

const askRows = await q(
  `SELECT DISTINCT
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
     raa.created_at
   FROM reviewer_author_asks raa
   JOIN reviewer_journal_contracts rjc
     ON rjc.reviewer_id = raa.reviewer_id
    AND rjc.contract_status = 'active'
   LEFT JOIN author_reviewer_blacklist arbl
     ON arbl.author_id = ?
    AND arbl.reviewer_id = raa.reviewer_id
   WHERE arbl.id IS NULL
     AND (
       rjc.journal_id = ?
       OR rjc.journal_id = ?
       OR rjc.journal_id = ?
     )`,
  [
    author.id,
selection.journal_id1 || null,
selection.journal_id2 || null,
selection.journal_id3 || null,
  ]
);

    const compatibleAsks = askRows.filter((row) =>
      reviewerAskMatchesSubmission(row, submission)
    );

 // ---------------------------------------------------
// Find highest competing author bid in this category
// ---------------------------------------------------
const competingBidRows = await q(
  `SELECT
     bid_eth
   FROM author_reviewer_bids
   WHERE class_code = ?
     AND division_code = ?`,
  [
    submission.class_code,
    submission.division_code,
  ]
);

let highestAuthorBidEth = null;

for (const row of competingBidRows) {
  const bid =
    row.bid_eth != null
      ? Number(row.bid_eth)
      : null;

  if (bid == null || !Number.isFinite(bid)) continue;

  if (
    highestAuthorBidEth === null ||
    bid > highestAuthorBidEth
  ) {
    highestAuthorBidEth = bid;
  }
}

    let lowestAskEth = null;
    for (const row of compatibleAsks) {
      const ask = row.starting_ask_eth != null ? Number(row.starting_ask_eth) : null;
      if (ask == null || !Number.isFinite(ask)) continue;
      if (lowestAskEth === null || ask < lowestAskEth) {
        lowestAskEth = ask;
      }
    }

    const actorBidEth =
      actorBid && actorBid.bid_eth != null
        ? Number(actorBid.bid_eth)
        : null;

    const actorInTheMoney =
      actorInMarket &&
      actorBidEth !== null &&
      lowestAskEth !== null &&
      actorBidEth >= lowestAskEth;

return res.json({
  ok: true,
  actorInMarket,
  actorBidEth,
  lowestAskEth,
  highestAuthorBidEth,
  actorInTheMoney,
});
  } catch (e) {
    console.error("GET /author/reviewer-market/view error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

// GET eligible journals for author's active submission
router.get("/market/eligible-journals",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.query.wallet || "")
      .trim()
      .toLowerCase();

    const search = String(req.query.search || "").trim();

    if (!wallet) {
      return res.status(400).json({
        ok: false,
        error: "wallet_required",
      });
    }

    // ---------------------------------------------------
    // 1. Find author
    // ---------------------------------------------------
    const authors = await q(
      `SELECT id, wallet, orcid_id
       FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );

    if (!authors.length) {
      return res.status(404).json({
        ok: false,
        error: "author_not_found",
      });
    }

    const author = authors[0];

    // ---------------------------------------------------
    // 2. Find active submission
    // ---------------------------------------------------
    const submissions = await q(
      `SELECT
         id,
         author_id,
         class_code,
         division_code,
         section_code,
         status
       FROM submissions
       WHERE author_id = ?
       AND status = 'uploaded'
       LIMIT 1`,
      [author.id]
    );

    if (!submissions.length) {
      return res.status(404).json({
        ok: false,
        error: "submission_not_found",
      });
    }

    const submission = submissions[0];

    // ---------------------------------------------------
    // 3. Build search filter
    // ---------------------------------------------------
    const params = [
      author.id,
      submission.class_code,
      submission.division_code,
      submission.section_code || null,
      submission.section_code || null,
    ];

    let searchSql = "";

    if (search) {
      searchSql = `
        AND (
          j.name LIKE ?
          OR j.slug LIKE ?
        )
      `;

      params.push(`%${search}%`);
      params.push(`%${search}%`);
    }

    // ---------------------------------------------------
    // 4. Find journals carrying matching reviewers
    // ---------------------------------------------------
    const rows = await q(
      `
      SELECT
        j.id AS journal_id,
        j.name AS journal_name,
        j.slug,
        j.status,
        COUNT(DISTINCT c.reviewer_id) AS reviewer_count
        FROM reviewer_journal_contracts c
        JOIN journals j
          ON j.id = c.journal_id
        LEFT JOIN author_reviewer_blacklist arb
          ON arb.author_id = ?
          AND arb.reviewer_id = c.reviewer_id
          AND arb.status = 'blacklisted'
        WHERE
        c.contract_status = 'active'
        AND c.categories_json IS NOT NULL
        AND JSON_TYPE(c.categories_json) = 'OBJECT'
        AND JSON_TYPE(
          JSON_EXTRACT(c.categories_json, '$.section_codes')
        ) = 'ARRAY'
        AND j.status = 'active'
        AND arb.id IS NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(c.categories_json, '$.class_code')) = ?

        AND JSON_UNQUOTE(JSON_EXTRACT(c.categories_json, '$.division_code')) = ?

        AND (
          (? IS NOT NULL AND JSON_CONTAINS(
            COALESCE(JSON_EXTRACT(c.categories_json, '$.section_codes'), JSON_ARRAY()),
            JSON_QUOTE(?)
          ))
          OR JSON_LENGTH(
            COALESCE(JSON_EXTRACT(c.categories_json, '$.section_codes'), JSON_ARRAY())
          ) = 0
        )

        ${searchSql}

      GROUP BY
        j.id,
        j.name,
        j.slug,
        j.status

      ORDER BY
        reviewer_count DESC,
        j.name ASC
      `,
      params
    );

    // ---------------------------------------------------
    // 5. Return journals
    // ---------------------------------------------------
    return res.json({
      ok: true,
      submission: {
        id: submission.id,
        class_code: submission.class_code,
        division_code: submission.division_code,
        section_code: submission.section_code || null,
      },
      journals: rows || [],
    });
  } catch (e) {
    console.error(
      "GET /author/market/eligible-journals error:",
      e
    );

    return res.status(500).json({
      ok: false,
      error: "server_error",
    });
  }
});

// GET author engagement status
router.get("/market/engagement",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.query.wallet || "").trim().toLowerCase();

    if (!wallet) {
      return res.status(400).json({ ok: false, error: "wallet_required" });
    }

    const authors = await q(
      `SELECT id FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );

    if (!authors.length) {
      return res.status(404).json({ ok: false, error: "author_not_found" });
    }

    const engagedRows = await q(
      `SELECT id
       FROM author_reviewer_blacklist
       WHERE author_id = ?
         AND status IN ('pending', 'A_accepted', 'R_accepted', 'active')
       LIMIT 1`,
      [authors[0].id]
    );

    res.set("Cache-Control", "no-store");

    return res.json({
      ok: true,
      engaged: engagedRows.length > 0
    });
  } catch (e) {
    console.error("GET /author/market/engagement error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

// GET current author journal selection
router.get("/market/journal-selection",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.query.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.query.wallet || "").trim().toLowerCase();

    if (!wallet) {
      return res.status(400).json({ ok: false, error: "wallet_required" });
    }

    const authors = await q(
      `SELECT id, wallet, orcid_id
       FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );

    if (!authors.length) {
      return res.status(404).json({ ok: false, error: "author_not_found" });
    }

    const author = authors[0];

    const submissions = await q(
      `SELECT id, author_id, class_code, division_code, section_code, status
       FROM submissions
       WHERE author_id = ?
       AND status = 'uploaded'
       LIMIT 1`,
      [author.id]
    );

    if (!submissions.length) {
      return res.status(404).json({ ok: false, error: "submission_not_found" });
    }

    const submission = submissions[0];

    const selections = await q(
      `SELECT
         s.id,
         s.author_id,
         s.submission_id,
         s.journal_id1,
         j1.name AS journal_name1,
         s.journal_id2,
         j2.name AS journal_name2,
         s.journal_id3,
         j3.name AS journal_name3,
         s.created_at,
         s.updated_at
       FROM author_journal_selections s
       LEFT JOIN journals j1 ON j1.id = s.journal_id1
       LEFT JOIN journals j2 ON j2.id = s.journal_id2
       LEFT JOIN journals j3 ON j3.id = s.journal_id3
       WHERE s.author_id = ?
         AND s.submission_id = ?
       LIMIT 1`,
      [author.id, submission.id]
    );

    return res.json({
      ok: true,
      author,
      submission,
      selection: selections[0] || null,
    });
  } catch (e) {
    console.error("GET /author/market/journal-selection error:", e);
    return res.status(500).json({ ok: false, error: "server_error" });
  }
});

// POST save author journal selection
router.post("/market/journal-selection",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.body?.wallet
    }),
    async (req, res) => {
  try {
    const wallet = String(req.body.wallet || "").trim().toLowerCase();

    const journal_id1 = req.body.journal_id1
      ? Number(req.body.journal_id1)
      : null;

    const journal_id2 = req.body.journal_id2
      ? Number(req.body.journal_id2)
      : null;

    const journal_id3 = req.body.journal_id3
      ? Number(req.body.journal_id3)
      : null;

    if (!wallet) {
      return res.status(400).json({
        ok: false,
        error: "wallet_required",
      });
    }

    // ---------------------------------------------------
    // 1. Find author
    // ---------------------------------------------------
    const authors = await q(
      `SELECT id, wallet, orcid_id
       FROM authors
       WHERE LOWER(wallet) = ?
       LIMIT 1`,
      [wallet]
    );

    if (!authors.length) {
      return res.status(404).json({
        ok: false,
        error: "author_not_found",
      });
    }

    const author = authors[0];

    // Author cannot enter reviewer market while engaged/pending elsewhere
    const engagedRows = await q(
      `SELECT id, reviewer_id, submission_id, status
       FROM author_reviewer_blacklist
       WHERE author_id = ?
         AND status IN ('pending', 'A_accepted', 'R_accepted', 'active')
       LIMIT 1`,
      [author.id]
    );

    if (engagedRows.length) {
      return res.status(409).json({
        ok: false,
        error: "author_engaged",
        message:
          "You cannot change journal selections while a review proposal or contract is outstanding.",
        engagement: engagedRows[0],
      });
    }

    // ---------------------------------------------------
    // 2. Find submission
    // ---------------------------------------------------
    const submissions = await q(
      `SELECT
         id,
         author_id,
         class_code,
         division_code,
         section_code,
         status
       FROM submissions
       WHERE author_id = ?
       AND status = 'uploaded'
       LIMIT 1`,
      [author.id]
    );

    if (!submissions.length) {
      return res.status(404).json({
        ok: false,
        error: "submission_not_found",
      });
    }

    const submission = submissions[0];

    // ---------------------------------------------------
    // 3. Prevent market entry overlap
    // ---------------------------------------------------
    const existingBid = await q(
      `SELECT id
       FROM author_reviewer_bids
       WHERE author_id = ?
       LIMIT 1`,
      [author.id]
    );

    if (existingBid.length) {
      return res.status(400).json({
        ok: false,
        error: "author_already_in_market",
      });
    }

    // ---------------------------------------------------
    // 4. Upsert selection
    // ---------------------------------------------------
    await q(
      `
      INSERT INTO author_journal_selections (
        author_id,
        submission_id,
        journal_id1,
        journal_id2,
        journal_id3,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, NOW(), NOW())
      ON DUPLICATE KEY UPDATE
        journal_id1 = VALUES(journal_id1),
        journal_id2 = VALUES(journal_id2),
        journal_id3 = VALUES(journal_id3),
        updated_at = NOW()
      `,
      [
        author.id,
        submission.id,
        journal_id1,
        journal_id2,
        journal_id3,
      ]
    );

    return res.json({
      ok: true,
      message: "Journal selections saved.",
      journals: {
        journal_id1,
        journal_id2,
        journal_id3,
      },
    });
  } catch (e) {
    console.error("POST /author/market/journal-selection error:", e);

    return res.status(500).json({
      ok: false,
      error: "server_error",
    });
  }
});

  return router;
}
