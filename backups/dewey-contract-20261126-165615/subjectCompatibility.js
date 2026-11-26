// Shared Dewey subject compatibility for reviewer-journal markets.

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

export const subjectsCompatible = (a, b) => {
  const classA = normStr(a.class_code);
  const classB = normStr(b.class_code);

  if (classA && classB && classA !== classB) return false;

  const divA = normStr(a.division_code);
  const divB = normStr(b.division_code);

  if (divA && divB && divA !== divB) return false;

  const secA = extractSections(a);
  const secB = extractSections(b);

  if (secA.size === 0 || secB.size === 0) return true;

  for (const s of secA) {
    if (secB.has(s)) return true;
  }

  return false;
};
