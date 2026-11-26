// Shared Dewey subject compatibility and contract classification.

const normStr = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

const extractSections = (row) => {
  const set = new Set();
  for (const v of [
    row.section_code1,
    row.section_code2,
    row.section_code3,
    row.section_code4,
    row.section_code5,
  ]) {
    const s = normStr(v);
    if (s) set.add(s);
  }
  return set;
};

export function computeContractCategories(a, b) {
  const classA = normStr(a.class_code);
  const classB = normStr(b.class_code);

  if (classA && classB && classA !== classB) {
    throw new Error("category_mismatch_class");
  }

  const divA = normStr(a.division_code);
  const divB = normStr(b.division_code);

  if (divA && divB && divA !== divB) {
    throw new Error("category_mismatch_division");
  }

  const secA = extractSections(a);
  const secB = extractSections(b);

  let section_codes;

  if (secA.size && secB.size) {
    section_codes = [...secA].filter(s => secB.has(s));

    if (!section_codes.length) {
      throw new Error("category_mismatch_section");
    }
  } else {
    section_codes = [...(secA.size ? secA : secB)];
  }

  return {
    class_code: classA || classB || null,
    division_code: divA || divB || null,
    section_codes,
  };
}

export const subjectsCompatible = (a, b) => {
  try {
    computeContractCategories(a, b);
    return true;
  } catch (err) {
    if (err.message.startsWith("category_mismatch_")) {
      return false;
    }
    throw err;
  }
};
