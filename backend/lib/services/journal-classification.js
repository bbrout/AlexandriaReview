import {
    computeContractCategories
} from '../subjectCompatibility.js';

function code(value) {
    if (typeof value !== 'string') {
        throw new Error('invalid_classification_code');
    }

    const normalized = value.trim();

    if (!normalized) {
        throw new Error('invalid_classification_code');
    }

    return normalized;
}

export function normalizeClassification(input) {
    const value = typeof input === 'string'
        ? JSON.parse(input)
        : input;

    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        !Array.isArray(value.section_codes)
    ) {
        throw new Error('invalid_classification');
    }

    return Object.freeze({
        class_code: code(value.class_code),
        division_code: code(value.division_code),
        section_codes: Object.freeze(
            [...new Set(value.section_codes.map(code))].sort()
        )
    });
}

export function classificationKey(input) {
    const c = normalizeClassification(input);

    return JSON.stringify([
        c.class_code,
        c.division_code,
        c.section_codes
    ]);
}

export function classificationsOverlap(first, second) {
    const a = normalizeClassification(first);
    const b = normalizeClassification(second);

    if (
        a.class_code !== b.class_code ||
        a.division_code !== b.division_code
    ) {
        return false;
    }

    if (
        a.section_codes.length === 0 ||
        b.section_codes.length === 0
    ) {
        return true;
    }

    return a.section_codes.some(
        section => b.section_codes.includes(section)
    );
}

export function classificationCovers(contract, subject) {
    const c = normalizeClassification(contract);
    const s = normalizeClassification(subject);

    if (
        c.class_code !== s.class_code ||
        c.division_code !== s.division_code
    ) {
        return false;
    }

    if (c.section_codes.length === 0) {
        return true;
    }

    if (s.section_codes.length === 0) {
        return false;
    }

    return s.section_codes.every(
        section => c.section_codes.includes(section)
    );
}

export function negotiateClassification(reviewer, journal) {
    return normalizeClassification(
        computeContractCategories(reviewer, journal)
    );
}

export function selectJournalRelationship(
    relationships,
    subject
) {
    const matches = relationships.filter(
        relationship =>
            relationship.contract_status === 'active' &&
            classificationCovers(
                relationship.categories_json,
                subject
            )
    );

    if (matches.length === 0) {
        throw new Error('journal_classification_not_covered');
    }

    if (matches.length !== 1) {
        throw new Error('journal_classification_ambiguous');
    }

    return matches[0];
}
