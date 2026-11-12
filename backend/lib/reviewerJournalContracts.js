  function normStr(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function uniq5(arr) {
  const out = [];
  const seen = new Set();
  for (const x of arr || []) {
    const s = normStr(x);
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= 5) break;
  }
  return out;
}

function extractSections(row) {
  return uniq5([
    row?.section_code1,
    row?.section_code2,
    row?.section_code3,
    row?.section_code4,
    row?.section_code5,
  ]);
}

function computeContractCategories(revTerms, jourTerms) {
  const classR = normStr(revTerms?.class_code);
  const classJ = normStr(jourTerms?.class_code);
  if (!classR || !classJ || classR !== classJ) {
    throw new Error("category_mismatch_class");
  }

  const divR = normStr(revTerms?.division_code);
  const divJ = normStr(jourTerms?.division_code);

  // allow broad-vs-specific, but not conflicting specific-vs-specific
  if (divR && divJ && divR !== divJ) {
    throw new Error("category_mismatch_division");
  }
  const division = divR || divJ || null;

  const secR = extractSections(revTerms);
  const secJ = extractSections(jourTerms);

  let section_codes = [];
  if (secR.length && secJ.length) {
    const setJ = new Set(secJ);
    section_codes = secR.filter((s) => setJ.has(s));
  } else if (secR.length) {
    section_codes = secR.slice();
  } else if (secJ.length) {
    section_codes = secJ.slice();
  } else {
    section_codes = [];
  }

  section_codes = uniq5(section_codes);

  return { class_code: classR, division_code: division, section_codes };
}

async function writeContractCategoriesJson(q, contractId, payload) {
  await q(
    `UPDATE reviewer_journal_contracts
     SET categories_json = ?, updated_at = NOW()
     WHERE id = ?`,
    [JSON.stringify(payload), contractId]
  );
}

async function loadLatestReviewerTerms(q, reviewerId) {
  // NOTE: if your reviewer_terms table uses version, change ORDER BY accordingly
  const rows = await q(
    `SELECT class_code, division_code,
            section_code1, section_code2, section_code3, section_code4, section_code5,
            id, created_at
     FROM reviewer_terms
     WHERE reviewer_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [reviewerId]
  );
  return rows[0] || null;
}

async function loadLatestJournalTerms(q, journalId) {
  const rows = await q(
    `SELECT class_code, division_code,
            section_code1, section_code2, section_code3, section_code4, section_code5,
            id, version, created_at
     FROM journal_terms
     WHERE journal_id = ?
     ORDER BY version DESC, id DESC
     LIMIT 1`,
    [journalId]
  );
  return rows[0] || null;
}


  // Ensure there is a contract row when a proposal becomes ACTIVE
export async function ensureContractFromBlacklist(conn, blacklistId) {
  const q = async (sql, params = []) => {
    const [rows] = await conn.query(sql, params);
    return rows;
  };
  // Look up the proposal row
  // Load only a current, accepted reviewer-journal proposal.
  const rows = await q(
    `SELECT reviewer_id, journal_id, agreed_percent
     FROM reviewer_journal_blacklist
     WHERE id = ?
       AND status = 'active'
       AND released_at IS NULL
     LIMIT 1`,
    [blacklistId]
  );

  if (!rows.length) {
    throw new Error("Active reviewer-journal proposal not found");
  }
  const bl = rows[0];

  // One contract per proposal, including across renegotiations.
  // The unique index prevents duplicate creation.
  await q(
    `INSERT INTO reviewer_journal_contracts
       (reviewer_id, journal_id, agreed_percent,
        contract_status, created_from_blacklist_id)
     VALUES (?, ?, ?, 'active', ?)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [bl.reviewer_id, bl.journal_id, bl.agreed_percent, blacklistId]
  );

  const existing = await q(
    `SELECT id, contract_status
     FROM reviewer_journal_contracts
     WHERE created_from_blacklist_id = ?
     LIMIT 1`,
    [blacklistId]
  );

  if (!existing.length) {
    throw new Error("Contract creation failed");
  }

  // Never reactivate a previously terminated contract.
  if (existing[0].contract_status !== "active") {
    throw new Error("Proposal contract is no longer active");
  }

  const contractId = existing[0].id;

  // Now compute + persist categories_json (this is the important missing piece)
  if (!contractId) {
    throw new Error("Contract ID missing after creation");
  }

  try {
    const revTerms = await loadLatestReviewerTerms(q, bl.reviewer_id);
    const jourTerms = await loadLatestJournalTerms(q, bl.journal_id);
    if (!revTerms || !jourTerms) {
      throw new Error(
        `Missing reviewer or journal terms for proposal ${blacklistId}`
      );
    }

    const cats = computeContractCategories(revTerms, jourTerms);

    const payload = {
      ...cats,
      source: "proposalsRoutes.ensureContractFromBlacklist",
      reviewer_terms_id: revTerms.id || null,
      journal_terms_id: jourTerms.id || null,
      computed_at: new Date().toISOString(),
    };

    await writeContractCategoriesJson(q, contractId, payload);

    console.log("[contracts] categories_json updated", {
      contractId,
      blacklistId,
      ...cats,
    });
  } catch (e) {
    console.warn("[contracts] Failed to compute/write categories_json", {
      blacklistId,
      contractId,
      err: e?.message || String(e),
    });
    throw e;
  }
}

