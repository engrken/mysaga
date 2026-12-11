export type AcademicPeriodSubject = {
  academicYear: string;
  term: string;
};

function normalizeAcademicYear(value: string) {
  return value.trim().toLocaleLowerCase().replace(/[–—−]/g, "-").replace(/\s+/g, "");
}

function normalizeAcademicTerm(value: string) {
  return value.trim().toLocaleLowerCase()
    .replace(/\bfirst\b/g, "1st")
    .replace(/\bsecond\b/g, "2nd")
    .replace(/\bthird\b/g, "3rd")
    .replace(/\s+/g, " ");
}

export function isSameAcademicPeriod(subject: AcademicPeriodSubject, academicYear: string, term: string) {
  return normalizeAcademicYear(subject.academicYear) === normalizeAcademicYear(academicYear)
    && normalizeAcademicTerm(subject.term) === normalizeAcademicTerm(term);
}


/**
 * Builds a bounded Prisma filter for the selected academic period.
 * Accepts the same legacy dash and ordinal aliases as isSameAcademicPeriod.
 */
export function academicPeriodPrismaFilter(academicYear: string, term: string) {
  const rawYear = academicYear.trim();
  const normalizedYear = rawYear.replace(/[–—−]/g, "-").replace(/\s+/g, "");
  const yearMatch = normalizedYear.match(/^(\d{4})-(\d{4})$/);
  const yearValues = new Set([rawYear, normalizedYear]);

  if (yearMatch) {
    const [, start, end] = yearMatch;
    for (const separator of ["-", "–", "—", "−"]) {
      for (const before of ["", " "]) {
        for (const after of ["", " "]) {
          yearValues.add(`${start}${before}${separator}${after}${end}`);
        }
      }
    }
  }

  const normalizedTerm = term.trim().replace(/\s+/g, " ");
  const termValues = new Set([normalizedTerm]);
  const aliases: Array<[RegExp, string]> = [
    [/\b1st\b/i, "First"],
    [/\bfirst\b/i, "1st"],
    [/\b2nd\b/i, "Second"],
    [/\bsecond\b/i, "2nd"],
    [/\b3rd\b/i, "Third"],
    [/\bthird\b/i, "3rd"]
  ];

  for (const [pattern, replacement] of aliases) {
    if (pattern.test(normalizedTerm)) {
      termValues.add(normalizedTerm.replace(pattern, replacement));
    }
  }

  return {
    academicYear: { in: [...yearValues], mode: "insensitive" as const },
    term: { in: [...termValues], mode: "insensitive" as const }
  };
}
