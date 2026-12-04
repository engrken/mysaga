export type StudentDirectoryName = {
  studentNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
};

type RosterStudent = {
  id: string;
  studentName: string;
  studentNumber?: string | null;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
};

type NameParts = {
  lastName: string;
  firstName: string;
  middleName: string;
  suffix: string;
};

const SURNAME_PARTICLES = new Set([
  "al", "ap", "af", "bin", "da", "das", "de", "del", "dela", "delas",
  "delos", "di", "do", "dos", "du", "la", "las", "le", "lo", "los",
  "san", "santa", "st", "saint", "van", "der", "den", "von"
]);

const NAME_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v", "vi", "2nd", "3rd", "4th"]);

/**
 * Produce an English A-Z comparison key. NFD separates accents from their
 * base letters, so N and Ñ (and other accented variants) compare equally.
 * The original display name is never changed.
 */
export function normalizeStudentNameSortKey(value: string | null | undefined): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeStudentNumber(value: string | null | undefined): string {
  return String(value ?? "").trim().toLocaleLowerCase("en").replace(/\s+/g, "");
}

function compareText(a: string, b: string): number {
  const left = normalizeStudentNameSortKey(a);
  const right = normalizeStudentNameSortKey(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function suffixKey(value: string): string {
  return normalizeStudentNameSortKey(value).replace(/\s+/g, "");
}

function isSuffix(value: string): boolean {
  return NAME_SUFFIXES.has(suffixKey(value));
}

/**
 * Fallback for old class-only entries without a matching Student Directory
 * row. Supports "Surname, Given Middle", conventional "Given Middle Surname",
 * common compound-surname particles, and generational suffixes.
 */
export function parseStudentNameParts(value: string): NameParts {
  return parseDisplayName(value);
}

function parseDisplayName(value: string): NameParts {
  const name = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!name) return { lastName: "", firstName: "", middleName: "", suffix: "" };

  const commaParts = name.split(",").map(part => part.trim()).filter(Boolean);
  if (!commaParts.length) return { lastName: "", firstName: "", middleName: "", suffix: "" };
  if (commaParts.length > 1 && !commaParts.slice(1).every(isSuffix)) {
    const trailingSuffix = commaParts.slice(1).filter(isSuffix).join(" ");
    const given = commaParts.slice(1).filter(part => !isSuffix(part)).join(" ");
    const givenParts = given.split(/\s+/).filter(Boolean);
    return {
      lastName: commaParts[0],
      firstName: givenParts[0] ?? "",
      middleName: givenParts.slice(1).join(" "),
      suffix: trailingSuffix
    };
  }

  const words = commaParts[0].split(/\s+/).filter(Boolean);
  const suffixes: string[] = [];
  while (words.length > 1 && isSuffix(words[words.length - 1])) {
    suffixes.unshift(words.pop()!);
  }

  let surnameStart = words.length - 1;
  while (
    surnameStart > 0 &&
    SURNAME_PARTICLES.has(normalizeStudentNameSortKey(words[surnameStart - 1]))
  ) {
    surnameStart--;
  }

  const givenParts = words.slice(0, surnameStart);
  return {
    lastName: words.slice(surnameStart).join(" "),
    firstName: givenParts[0] ?? "",
    middleName: givenParts.slice(1).join(" "),
    suffix: suffixes.join(" ")
  };
}

/**
 * Sort a copy of the roster by authoritative Student Directory surname when
 * the Student ID matches. Older/imported rows fall back to their display name.
 * Tie-break order: given name, middle name, suffix, Student ID, enrollment ID.
 */
export function sortRosterBySurname<T extends RosterStudent>(
  roster: readonly T[],
  directoryNames: readonly StudentDirectoryName[] = []
): T[] {
  const directoryByNumber = new Map<string, StudentDirectoryName>();
  for (const entry of directoryNames) {
    const key = normalizeStudentNumber(entry.studentNumber);
    if (key && entry.lastName?.trim()) directoryByNumber.set(key, entry);
  }

  const partsById = new Map<string, NameParts>();
  const partsFor = (student: T): NameParts => {
    const existing = partsById.get(student.id);
    if (existing) return existing;

    const directory = directoryByNumber.get(normalizeStudentNumber(student.studentNumber));
    const hasStructuredParts = Boolean(student.lastName?.trim() && student.firstName?.trim());
    const parts = hasStructuredParts
      ? {
          lastName: student.lastName!.trim(),
          firstName: student.firstName!.trim(),
          middleName: student.middleName?.trim() ?? "",
          suffix: ""
        }
      : directory
        ? {
            lastName: directory.lastName,
            firstName: directory.firstName,
            middleName: directory.middleName ?? "",
            suffix: ""
          }
        : parseDisplayName(student.studentName);

    partsById.set(student.id, parts);
    return parts;
  };

  return [...roster].sort((a, b) => {
    const left = partsFor(a);
    const right = partsFor(b);
    return (
      compareText(left.lastName, right.lastName) ||
      compareText(left.firstName, right.firstName) ||
      compareText(left.middleName, right.middleName) ||
      compareText(left.suffix, right.suffix) ||
      compareText(normalizeStudentNumber(a.studentNumber), normalizeStudentNumber(b.studentNumber)) ||
      compareText(a.id, b.id)
    );
  });
}


/**
 * Render the official class-roll name from structured Student Directory fields.
 * The middle name is intentionally excluded. When the directory record is
 * unavailable or incomplete, preserve the legacy/imported class name verbatim.
 */
export function formatStudentDisplayName(
  directory: Pick<StudentDirectoryName, "firstName" | "lastName"> | null | undefined,
  fallbackName: string
): string {
  const firstName = String(directory?.firstName ?? "").trim().replace(/\s+/g, " ");
  const lastName = String(directory?.lastName ?? "").trim().replace(/\s+/g, " ");
  if (!firstName || !lastName) return fallbackName;
  return (lastName + ", " + firstName).toLocaleUpperCase("en-PH");
}

/** Add a display-only name while keeping the stored studentName untouched. */
export function addStudentDisplayNames<T extends RosterStudent>(
  roster: readonly T[],
  directoryNames: readonly StudentDirectoryName[] = []
): Array<T & { displayName: string }> {
  const directoryByNumber = new Map<string, StudentDirectoryName>();
  for (const entry of directoryNames) {
    const key = normalizeStudentNumber(entry.studentNumber);
    if (key) directoryByNumber.set(key, entry);
  }
  return roster.map(student => ({
    ...student,
    displayName: formatStudentDisplayName(
      directoryByNumber.get(normalizeStudentNumber(student.studentNumber)),
      student.studentName
    )
  }));
}
