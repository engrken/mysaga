import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const attendance = read("src/app/api/teacher/subjects/[subjectId]/attendance/route.ts");
const bulkScores = read("src/app/api/teacher/subjects/[subjectId]/bulk-scores/route.ts");
const studentSearch = read("src/app/api/teacher/student-search/route.ts");
const activityDrive = read("src/app/api/teacher/activities/drive-attachment/route.ts");
const lmsDrive = read("src/app/api/lms/classes/[classId]/drive-attachment/route.ts");

test("attendance GET, POST and PUT use verified school-principal transactions", () => {
  assert.doesNotMatch(attendance, /\bprisma\./);
  for (const signature of ["export async function GET", "export async function POST", "export async function PUT"]) {
    const start = attendance.indexOf(signature);
    const next = attendance.indexOf("export async function ", start + signature.length);
    const handler = attendance.slice(start, next < 0 ? undefined : next);
    assert.ok(handler.includes("withSchoolPrincipalContextTransaction(principal"));
    assert.ok(handler.includes("SchoolPrincipalContextError"));
  }
  assert.ok(attendance.includes("tx.studentDirectory.findMany"));
  assert.ok(attendance.includes("tx.assessment.create"));
  assert.ok(attendance.includes("tx.score.createMany"));
  assert.ok(attendance.includes("tx.$executeRaw"));
});

test("bulk score import locks the owned Subject and validates rows before scoped upserts", () => {
  assert.doesNotMatch(bulkScores, /\bprisma\./);
  assert.ok(bulkScores.includes("withSchoolPrincipalContextTransaction(principal"));
  const lock = bulkScores.indexOf("FOR UPDATE");
  const subjectRead = bulkScores.indexOf("tx.subject.findFirst", lock);
  const validate = bulkScores.indexOf("const seen = new Set", subjectRead);
  const upsert = bulkScores.indexOf('INSERT INTO "Score"', validate);
  const audit = bulkScores.indexOf("tx.auditEvent", upsert);
  assert.ok(lock >= 0 && subjectRead > lock && validate > subjectRead && upsert > validate && audit > upsert);
  assert.ok(bulkScores.includes("for (let offset = 0; offset < parsed.data.scores.length; offset += 500)"));
});

test("teacher student search reads enrollments and directory names in one principal transaction", () => {
  assert.doesNotMatch(studentSearch, /\bprisma\./);
  assert.ok(studentSearch.includes("withSchoolPrincipalContextTransaction(principal"));
  assert.ok(studentSearch.includes("tx.enrollment.findMany"));
  assert.ok(studentSearch.includes("tx.studentDirectory.findMany"));
});

test("teacher and LMS Drive attachment routes use scoped DB lookups before external Drive verification", () => {
  for (const source of [activityDrive, lmsDrive]) {
    assert.doesNotMatch(source, /\bprisma\./);
    const transaction = source.indexOf("withSchoolPrincipalContextTransaction(principal");
    const subjectLookup = source.indexOf("tx.subject.findFirst", transaction);
    const connectionLookup = source.indexOf("tx.googleDriveConnection.findUnique", subjectLookup);
    const externalLookup = source.indexOf("getGoogleDriveFile", connectionLookup);
    assert.ok(transaction >= 0 && subjectLookup > transaction && connectionLookup > subjectLookup && externalLookup > connectionLookup);
  }
});
