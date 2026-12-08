const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = file => fs.readFileSync(path.join(process.cwd(), file), "utf8");
const schema = read("prisma/schema.prisma");
const migration = read("prisma/migrations/20261201000100_grade_verification_email_delivery/migration.sql");
const helper = read("src/lib/grade-verification-email.ts");
const route = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
const manualRoute = read("src/app/api/teacher/subjects/[subjectId]/email-verified/route.ts");
const portal = read("src/components/Portal.tsx");

test("grade verification creates a durable per-student outbox in the same transaction", () => {
  assert.match(schema, /enum GradeEmailDeliveryStatus[\s\S]*?PENDING[\s\S]*?SENDING[\s\S]*?SENT[\s\S]*?FAILED[\s\S]*?SKIPPED/);
  assert.match(schema, /model GradeVerificationEmailDelivery[\s\S]*?@@unique\(\[subjectId, enrollmentId, verificationAt\]/);
  assert.match(migration, /CREATE TABLE "GradeVerificationEmailDelivery"/);
  assert.match(migration, /FOREIGN KEY \("subjectId"\)/);
  assert.match(migration, /FOREIGN KEY \("enrollmentId"\)/);
  const verifyStart = route.indexOf('if ("verifyGrades" in input)');
  const verifyEnd = route.indexOf('if (subject.gradeStatus === "VERIFIED")', verifyStart);
  const verify = route.slice(verifyStart, verifyEnd);
  assert.match(verify, /updateMany[\s\S]*gradeStatus: "SUBMITTED"[\s\S]*gradeStatus: "VERIFIED"/);
  assert.match(verify, /gradeVerificationEmailDelivery\.createMany/);
  assert.ok(verify.indexOf("gradeVerificationEmailDelivery.createMany") < verify.indexOf("return true;"));
});

test("delivery claims are concurrency-safe and already-sent students are not emailed again", () => {
  assert.match(helper, /status: \{ in: \["PENDING", "FAILED", "SKIPPED"\] \}/);
  assert.match(helper, /status: "SENDING", lastAttemptAt: \{ lt: staleBefore \}/);
  assert.match(helper, /status: "SENT", sentAt: new Date\(\)/);
  assert.match(helper, /updateMany\([\s\S]*?where: \{[\s\S]*?id: delivery\.id/);
  assert.match(helper, /status: \{ in: \["PENDING", "SENDING", "FAILED"\] \}/);
});

test("student emails contain only a verification notice and the canonical SAGA link", () => {
  assert.match(helper, /"Your grades have been verified and submitted to the Registrar\."/);
  assert.match(helper, /"Sign in to the SAGA Portal to view your academic records:"/);
  assert.match(helper, /https:\/\/sagaportal\.online\/dashboard/);
  assert.doesNotMatch(helper, /finalGradeOverride|finalPercent|remarks|gradeBands|calculateFinal/);
  assert.doesNotMatch(helper, /VERCEL_URL/);
});

test("recipient selection requires a verified portal email and does not silently override an existing account", () => {
  assert.match(helper, /account\s*\?\s*\(account\.emailVerifiedAt \? account\.email : null\)/);
  assert.match(helper, /: number \? directoryEmailByNumber\.get\(number\) : null/);
});

test("teacher can select and unselect individual eligible recipients", () => {
  assert.match(portal, /Select students to notify/);
  assert.match(portal, /gradeEmailSelectedIds/);
  assert.match(portal, /Select all eligible/);
  assert.match(portal, /Unselect all/);
  assert.match(portal, /Send to selected/);
  assert.match(manualRoute, /enrollmentIds/);
  assert.match(manualRoute, /One or more selected students are not enrolled in this class/);
  assert.match(manualRoute, /export async function GET/);
  assert.match(manualRoute, /pending: result\\.pending/);
});

test("selected email sends are scoped to chosen current enrollments and preserve sent-notice deduplication", () => {
  assert.match(helper, /selectedIds = input\\.enrollmentIds/);
  assert.match(helper, /allDeliveries\\.filter\\(delivery => selectedIds\\.has\\(delivery\\.enrollmentId\\)\\)/);
  assert.match(helper, /status: \\{ in: \\["PENDING", "FAILED", "SKIPPED"\\] \\}/);
  assert.match(helper, /status: "SENT", sentAt: new Date\\(\\)/);
});
