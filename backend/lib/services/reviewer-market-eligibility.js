/**
 * Reviewer-author market eligibility.
 *
 * Journal contracts are authoritative.
 * Current reviewer terms cannot expand contractual coverage.
 */

const norm = value =>
    value == null ? "" : String(value).trim();

export function normalizeSubject(row) {
    if (!row || typeof row !== "object") return null;

    const classCode = norm(row.class_code);
    const divisionCode = norm(row.division_code);

    if (!classCode || !divisionCode) return null;

    const sections = [...new Set(
        [1, 2, 3, 4, 5]
            .map(i => norm(row[`section_code${i}`]))
            .filter(Boolean)
    )];

    return { classCode, divisionCode, sections };
}

export function normalizeContract(contract) {
    if (!contract || contract.contract_status !== "active") {
        return null;
    }

    let categories = contract.categories_json;

    try {
        if (typeof categories === "string") {
            categories = JSON.parse(categories);
        }
    } catch {
        return null;
    }

    if (!categories || typeof categories !== "object") {
        return null;
    }

    const classCode = norm(categories.class_code);
    const divisionCode = norm(categories.division_code);

    if (!classCode || !divisionCode) return null;

    if (!Array.isArray(categories.section_codes)) {
        return null;
    }

    if (categories.section_codes.some(
        value => typeof value !== "string" || !value.trim()
    )) {
        return null;
    }

    const sections = [...new Set(
        categories.section_codes.map(norm)
    )];

    return { classCode, divisionCode, sections };
}

export function evaluateReviewerCoverage(subject, contracts) {
    const offered = normalizeSubject(subject);

    if (!offered) {
        return {
            eligible: false,
            reason: "invalid_subject"
        };
    }

    const matching = contracts
        .map(normalizeContract)
        .filter(Boolean)
        .filter(c =>
            c.classCode === offered.classCode &&
            c.divisionCode === offered.divisionCode
        );

    if (!matching.length) {
        return {
            eligible: false,
            reason: "no_compatible_journal_contract"
        };
    }

    if (matching.some(c => c.sections.length === 0)) {
        return {
            eligible: true,
            reason: "division_covered"
        };
    }

    if (offered.sections.length === 0) {
        return {
            eligible: false,
            reason: "division_not_fully_covered"
        };
    }

    const covered = new Set(
        matching.flatMap(c => c.sections)
    );

    const missingSections = offered.sections.filter(
        section => !covered.has(section)
    );

    return {
        eligible: missingSections.length === 0,
        reason: missingSections.length
            ? "sections_not_covered"
            : "sections_covered",
        missingSections
    };
}

export async function loadReviewerCoverage(
    q, reviewerId, subject, { lock = false } = {}
) {
    const contracts = await q(`
        SELECT id, journal_id, contract_status, categories_json
        FROM reviewer_journal_contracts
        WHERE reviewer_id = ?
          AND contract_status = 'active'
        ORDER BY id
        ${lock ? "FOR UPDATE" : ""}
    `, [reviewerId]);

    return evaluateReviewerCoverage(subject, contracts);
}
