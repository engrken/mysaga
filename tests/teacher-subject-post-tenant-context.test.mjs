import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../src/app/api/teacher/subjects/[subjectId]/route.ts", import.meta.url), "utf8");

test("teacher Subject POST performs all Subject, quota, roster, directory and assessment queries in one principal transaction", () => {
  const start = source.indexOf("export async function POST(request: Request, context: Context)");
  assert.ok(start >= 0);
  const post = source.slice(start);
  assert.equal((post.match(/withSchoolPrincipalContextTransaction/g) ?? []).length, 1);
  assert.ok(post.includes("lockSubjectAndReadGradeStatus(tx, subjectId"));
  assert.ok(post.includes("tx.subject.findFirst"));
  assert.ok(post.includes("tx.school.findUnique"));
  assert.ok(post.includes("tx.enrollment.count"));
  assert.ok(post.includes("tx.enrollment.createManyAndReturn"));
  assert.ok(post.includes("tx.studentDirectory.findMany"));
  assert.ok(post.includes("tx.assessment.create"));
  assert.ok(post.includes("tx.score.createMany"));
  assert.ok(post.includes("tx.auditEvent.create"));
  assert.doesNotMatch(post, /\bprisma\./);
});

test("teacher Subject POST performs Google Chat sync only after the transaction commits", () => {
  const start = source.indexOf("export async function POST(request: Request, context: Context)");
  const post = source.slice(start);
  const transactionEnd = post.indexOf("    });\n\n    for (const enrollmentId of googleChatEnrollmentIds)");
  const syncStart = post.indexOf("for (const enrollmentId of googleChatEnrollmentIds)");
  assert.ok(transactionEnd > 0 && syncStart > transactionEnd);
  assert.ok(post.includes("await syncGoogleChatEnrollment(enrollmentId, teacher.schoolId)"));
});
