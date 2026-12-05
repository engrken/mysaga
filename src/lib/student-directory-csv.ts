export type StudentDirectoryCsvRow = {
  line: number; studentNumber: string; firstName: string; middleName: string | null;
  lastName: string; email: string; courseProgram: string; yearLevel: string; section: string | null;
};
export type StudentDirectoryCsvIssue = { line: number; message: string };
const MAX_IMPORT_ROWS = 250;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function splitCsvRecords(source: string): { cells: string[]; line: number }[] {
  const records: { cells: string[]; line: number }[] = [];
  let cells: string[] = [], cell = "", quoted = false, line = 1, recordLine = 1;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') { cell += '"'; index += 1; }
        else quoted = false;
      } else { if (character === "\n") line += 1; cell += character; }
      continue;
    }
    if (character === '"' && cell.length === 0) { quoted = true; continue; }
    if (character === ",") { cells.push(cell); cell = ""; continue; }
    if (character === "\r" || character === "\n") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      cells.push(cell);
      if (cells.some(value => value.trim() !== "")) records.push({ cells, line: recordLine });
      cells = []; cell = ""; line += 1; recordLine = line; continue;
    }
    if (character === '"') throw new Error("CSV contains a quote in an unquoted field. Check the row formatting.");
    cell += character;
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field. Check the last row.");
  cells.push(cell);
  if (cells.some(value => value.trim() !== "")) records.push({ cells, line: recordLine });
  return records;
}
function normalizeHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}
function firstHeaderIndex(headers: string[], names: string[]): number {
  return headers.findIndex(header => names.includes(header));
}
export function parseStudentDirectoryCsv(source: string): { rows: StudentDirectoryCsvRow[]; issues: StudentDirectoryCsvIssue[] } {
  const records = splitCsvRecords(source.replace(/^\uFEFF/, ""));
  if (records.length < 2) throw new Error("The CSV must contain a header row and at least one student row.");
  const headers = records[0].cells.map(normalizeHeader);
  const columns = {
    studentNumber: firstHeaderIndex(headers, ["studentnumber", "studentid", "studentno"]),
    firstName: firstHeaderIndex(headers, ["firstname", "first"]),
    middleName: firstHeaderIndex(headers, ["middlename", "middle"]),
    lastName: firstHeaderIndex(headers, ["lastname", "last"]),
    email: firstHeaderIndex(headers, ["email", "emailaddress"]),
    courseProgram: firstHeaderIndex(headers, ["courseprogram", "program", "course"]),
    yearLevel: firstHeaderIndex(headers, ["yearlevel", "year"]),
    section: firstHeaderIndex(headers, ["section"])
  };
  const required = ["studentNumber", "firstName", "lastName", "email", "courseProgram", "yearLevel"] as const;
  const missing = required.filter(name => columns[name] < 0);
  if (missing.length) {
    const labels: Record<(typeof required)[number], string> = {
      studentNumber: "Student Number", firstName: "First Name", lastName: "Last Name",
      email: "Email", courseProgram: "Course/Program", yearLevel: "Year Level"
    };
    throw new Error("Missing required CSV column(s): " + missing.map(name => labels[name]).join(", ") + ".");
  }
  const dataRecords = records.slice(1);
  if (dataRecords.length > MAX_IMPORT_ROWS) throw new Error("Import is limited to " + MAX_IMPORT_ROWS + " student rows per file. Split the CSV into smaller files.");
  const rows: StudentDirectoryCsvRow[] = [], issues: StudentDirectoryCsvIssue[] = [];
  const seenNumbers = new Set<string>(), seenEmails = new Set<string>();
  for (const record of dataRecords) {
    const value = (name: keyof typeof columns) => {
      const column = columns[name]; return column < 0 ? "" : (record.cells[column] ?? "").trim();
    };
    const row: StudentDirectoryCsvRow = {
      line: record.line, studentNumber: value("studentNumber").toUpperCase(),
      firstName: value("firstName"), middleName: value("middleName") || null,
      lastName: value("lastName"), email: value("email").toLowerCase(),
      courseProgram: value("courseProgram"), yearLevel: value("yearLevel"), section: value("section") || null
    };
    const problems: string[] = [];
    if (!row.studentNumber) problems.push("Student Number is required");
    if (!row.firstName) problems.push("First Name is required");
    if (!row.lastName) problems.push("Last Name is required");
    if (!row.email || !EMAIL_PATTERN.test(row.email)) problems.push("Enter a valid email address");
    if (!row.courseProgram) problems.push("Course/Program is required");
    if (!row.yearLevel) problems.push("Year Level is required");
    if (row.studentNumber.length > 40) problems.push("Student Number exceeds 40 characters");
    if (row.firstName.length > 120 || (row.middleName?.length ?? 0) > 120 || row.lastName.length > 120) problems.push("A name field exceeds 120 characters");
    if (row.email.length > 200) problems.push("Email exceeds 200 characters");
    if (row.courseProgram.length > 120) problems.push("Course/Program exceeds 120 characters");
    if (row.yearLevel.length > 40) problems.push("Year Level exceeds 40 characters");
    if ((row.section?.length ?? 0) > 40) problems.push("Section exceeds 40 characters");
    if (!problems.length && seenNumbers.has(row.studentNumber)) problems.push("Student Number is duplicated in this CSV");
    if (!problems.length && seenEmails.has(row.email)) problems.push("Email is duplicated in this CSV");
    if (problems.length) { issues.push({ line: record.line, message: problems.join("; ") }); continue; }
    seenNumbers.add(row.studentNumber); seenEmails.add(row.email); rows.push(row);
  }
  return { rows, issues };
}