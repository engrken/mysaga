import test from "node:test";
import assert from "node:assert/strict";
import { parseStudentDirectoryCsv } from "../src/lib/student-directory-csv.ts";

test("parses quoted fields, commas, escaped quotes, CRLF and optional columns", () => {
  const csv = [
    "Student Number,First Name,Middle Name,Last Name,Email,Course/Program,Year Level,Section",
    '2026-0001,Juan,,"Santos, Jr.",juan@example.edu,BS ECE,1st Year,A',
    '2026-0002,"Maria ""Mae""",Cruz,Reyes,maria@example.edu,BS IT,2nd Year,'
  ].join("\r\n");
  const result = parseStudentDirectoryCsv(csv);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].lastName, "Santos, Jr.");
  assert.equal(result.rows[0].section, "A");
  assert.equal(result.rows[1].firstName, 'Maria "Mae"');
  assert.equal(result.rows[1].middleName, "Cruz");
  assert.equal(result.rows[1].section, null);
  assert.deepEqual(result.issues, []);
});

test("normalizes Student Numbers and emails and reports invalid rows by source line", () => {
  const csv = ["studentNumber,firstName,lastName,email,courseProgram,yearLevel",
    " 2026-0001 ,Juan,Santos,JUAN@example.edu,BS ECE,1st Year",
    "2026-0002,,Reyes,invalid,BS IT,2nd Year"].join("\n");
  const result = parseStudentDirectoryCsv(csv);
  assert.equal(result.rows[0].studentNumber, "2026-0001");
  assert.equal(result.rows[0].email, "juan@example.edu");
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].line, 3);
  assert.match(result.issues[0].message, /First Name is required/);
  assert.match(result.issues[0].message, /valid email/);
});

test("skips duplicate student numbers and emails within the upload", () => {
  const csv = ["studentNumber,firstName,lastName,email,courseProgram,yearLevel",
    "A-1,Juan,Santos,juan@example.edu,BS ECE,1st Year",
    "a-1,Maria,Reyes,maria@example.edu,BS ECE,1st Year",
    "A-3,Jose,Cruz,JUAN@example.edu,BS ECE,1st Year"].join("\n");
  const result = parseStudentDirectoryCsv(csv);
  assert.equal(result.rows.length, 1);
  assert.equal(result.issues.length, 2);
  assert.match(result.issues[0].message, /Student Number is duplicated/);
  assert.match(result.issues[1].message, /Email is duplicated/);
});

test("rejects missing required columns, malformed quotes and more than 250 rows", () => {
  assert.throws(() => parseStudentDirectoryCsv("studentNumber,firstName\nA-1,Juan"), /Missing required CSV column/);
  assert.throws(() => parseStudentDirectoryCsv('studentNumber,firstName,lastName,email,courseProgram,yearLevel\nA-1,"Juan,Santos,juan@example.edu,BS ECE,1st Year'), /unclosed quoted field/);
  const header = "studentNumber,firstName,lastName,email,courseProgram,yearLevel";
  const rows = Array.from({ length: 251 }, (_, i) => "S" + i + ",A,B,a" + i + "@example.edu,BS ECE,1st Year");
  assert.throws(() => parseStudentDirectoryCsv([header, ...rows].join("\n")), /limited to 250/);
});