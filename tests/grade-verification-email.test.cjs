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
const forgotPassword = read("src/app/api/auth/forgot-password/route.ts");
const portalAccount = read("src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts");
const tenantInvitations = read("src/lib/tenant-invitations.ts");
const portalLinks = read("src/lib/portal-links.ts");

test("grade verification creates a durable per-student outbox in the same transaction", () => {
  assert.match(schema, /enum GradeEmailDeliveryStatus[\s\S]*?PENDING[\s\S]*?SENDING[\s\S]*?SENT[\s\S]*?FAILED[\s\S]*?SKIPPED/);
  assert.match(schema, /model GradeVerificationEmailDelivery[\s\S]*?@@unique\(\[subjectId, enrollmentId, verificationAt\]/);
  assert.match(migration, /CREATE TABLE "GradeVerificationEmailDelivery"/);
  assert.match(migration, /FOREIGN KEY \("subjectId"\)/);
  assert.match(migration, /FOREIGN KEY \("enrollmentId"\)/);
  const verifyStart = route.indexOf('if ("verifyGrades" in input)');
  const verifyEnd = route.indexOf('if (subject.gradeStatus === "VERIFIED")', verifyStart);
  const verify = route.slice(verifyStart, verifyEnd);
  assert.match(verify, /FOR UPDATE/);
  assert.match(verify, /updateMany[\s\S]*gradeStatus: "SUBMITTED"[\s\S]*gradeStatus: "VERIFIED"/);
  assert.match(verify, /expectedSubmittedAt\?\.getTime\(\)/);
  assert.match(verify, /gradeVerificationEmailDelivery\.createMany/);
  assert.ok(verify.indexOf("gradeVerificationEmailDelivery.createMany") < verify.indexOf("return { ok: true as const"));
});

test("delivery claims are concurrency-safe and already-sent students are not emailed again", () => {
  assert.match(helper, /status: \{ in: \["PENDING", "FAILED", "SKIPPED"\] \}/);
  assert.match(helper, /status: "SENDING", lastAttemptAt: \{ lt: staleBefore \}/);
  assert.match(helper, /status: "SENT" as const, sentAt: new Date\(\)/);
  assert.match(helper, /updateMany\([\s\S]*?where: \{[\s\S]*?id: delivery\.id/);
  assert.match(helper, /status: \{ in: \["PENDING", "SENDING", "FAILED"\] \}/);
});

test("student emails contain only a verification notice and the canonical SAGA link", () => {
  assert.match(helper, /"Your grades have been verified and submitted to the Registrar\."/);
  assert.match(helper, /"Sign in to the SAGA Portal to view your academic records:"/);
  assert.ok(helper.includes('portalAppUrl("/dashboard")'));
  assert.doesNotMatch(helper, /finalGradeOverride|finalPercent|remarks|gradeBands|calculateFinal/);
  assert.doesNotMatch(helper, /VERCEL_URL/);
});

test("recipient selection requires a verified portal email and does not silently override an existing account", () => {
  assert.match(helper, /account\s*\?\s*\(account\.emailVerifiedAt \? account\.email : null\)/);
  assert.match(helper, /: number \? directoryEmailByNumber\.get\(number\) : null/);
});

test("teacher can select and unselect individual eligible recipients", () => {
  assert.ok(portal.includes("Select students to notify"));
  assert.ok(portal.includes("gradeEmailSelectedIds"));
  assert.ok(portal.includes("Select all eligible"));
  assert.ok(portal.includes("Unselect all"));
  assert.ok(portal.includes("Send to selected"));
  assert.ok(manualRoute.includes("enrollmentIds"));
  assert.ok(helper.includes("One or more selected students are not enrolled in this class."));
  assert.ok(manualRoute.includes("GradeVerificationEmailError"));
  assert.ok(manualRoute.includes("export async function GET"));
  assert.ok(manualRoute.includes("pending: result.pending"));
});

test("selected email sends are scoped to chosen current enrollments and preserve sent-notice deduplication", () => {
  assert.ok(helper.includes("const selectedIds = input.enrollmentIds ? new Set(input.enrollmentIds) : null;"));
  assert.ok(helper.includes("allDeliveries.filter(delivery => selectedIds.has(delivery.enrollmentId))"));
  assert.ok(helper.includes('status: { in: ["PENDING", "FAILED", "SKIPPED"] }'));
  assert.ok(helper.includes('status: "SENT" as const, sentAt: new Date(), lastError: null'));
});

test("teacher controls automatic grade-verification email delivery with an accessible on/off switch", () => {
  assert.ok(route.includes("parsed.data.sendEmailNotifications !== false"));
  assert.ok(route.includes("deferred: true"));
  assert.ok(portal.includes("className=\"form-check form-switch"));
  assert.ok(portal.includes('role="switch"'));
  assert.ok(portal.includes("aria-checked={autoSendGradeNotifications}"));
  assert.ok(portal.includes('id="gradeEmailNotifyToggle"'));
  assert.ok(portal.includes('htmlFor="gradeEmailNotifyToggle"'));
  assert.ok(portal.includes("Notify students by email when grades are verified"));
  assert.ok(portal.includes("Off: keep notices pending so you can choose recipients manually."));
  assert.ok(portal.includes("sendEmailNotifications: autoSendGradeNotifications"));
  assert.ok(portal.includes("delivery?.deferred"));
});


test("email notification links use the canonical SAGA application domain", () => {
  assert.ok(forgotPassword.includes('portalAppUrl("/reset-password")'));
  assert.ok(portalAccount.includes('portalAppUrl("/reset-password")'));
  assert.ok(tenantInvitations.includes('portalAppUrl("/register")'));
  assert.ok(!forgotPassword.includes("mysaga.vercel.app"));
  assert.ok(!portalAccount.includes("mysaga.vercel.app"));
  assert.ok(!helper.includes("mysaga.vercel.app"));
  assert.ok(portalLinks.includes('https://my.sagaportal.online'));
});

test("grade correction supersedes unsent notices from the previous verification revision", () => {
  const start = route.indexOf('if ("gradeChange" in input)');
  const end = route.indexOf('if ("recallGrades" in input)', start);
  assert.ok(start >= 0 && end > start);
  const correction = route.slice(start, end);

  const transactionStart = correction.indexOf("const saved = await prisma.$transaction");
  const transactionEnd = correction.indexOf("if (!saved.ok)", transactionStart);
  assert.ok(transactionStart >= 0 && transactionEnd > transactionStart);
  const transaction = correction.slice(transactionStart, transactionEnd);

  const classUpdate = transaction.indexOf("tx.subject.update(");
  const outboxUpdate = transaction.indexOf("tx.gradeVerificationEmailDelivery.updateMany(");
  const historyWrite = transaction.indexOf("tx.gradeChangeHistory.create(");
  const auditWrite = transaction.indexOf("tx.auditEvent.create(");

  assert.ok(classUpdate >= 0 && outboxUpdate > classUpdate);
  assert.ok(historyWrite > outboxUpdate && auditWrite > historyWrite);
  assert.match(transaction, /status: \{ in: \["PENDING", "FAILED"\] \}/);
  assert.match(transaction, /status: "SKIPPED"/);
  assert.match(transaction, /prior verification notice was superseded/);
  assert.match(transaction, /leave already-claimed SENDING/);
  assert.doesNotMatch(transaction, /status: \{ in: \["PENDING", "FAILED", "SENDING", "SENT"\] \}/);
});


test("grade verification email reads, outbox claims, delivery states and audit writes use verified school-principal transactions", () => {
  assert.match(helper, /withSchoolPrincipalContextTransaction\(principal\(input\), async tx/);
  assert.match(helper, /tx\.subject\.findFirst/);
  assert.match(helper, /tx\.gradeVerificationEmailDelivery\.createMany/);
  assert.match(helper, /tx\.gradeVerificationEmailDelivery\.findMany/);
  assert.match(helper, /tx\.studentDirectory\.findMany/);
  assert.match(helper, /tx\.user\.findMany/);
  assert.match(helper, /tx\.gradeVerificationEmailDelivery\.updateMany/);
  assert.match(helper, /tx\.gradeVerificationEmailDelivery\.count/);
  assert.match(helper, /tx\.auditEvent\.create/);
  assert.doesNotMatch(helper, /\bprisma\./);
});

test("SMTP delivery is outside database transactions and preserves bounded outbox batches", () => {
  const claim = helper.indexOf("const claimedIds = await withSchoolPrincipalContextTransaction");
  const smtp = helper.indexOf("await sendPortalEmail", claim);
  const record = helper.indexOf("const recorded = await withSchoolPrincipalContextTransaction", smtp);
  assert.ok(claim >= 0 && smtp > claim && record > smtp);
  assert.match(helper, /offset \+= 5/);
  assert.match(helper, /status: "SENDING", lastAttemptAt: \{ lt: staleBefore \}/);
  assert.match(helper, /status: "SENDING",\s*lastAttemptAt: claimAt/);
  assert.match(helper, /status: "SENT" as const/);
  assert.match(helper, /status: "FAILED" as const/);
  assert.match(helper, /status: "SKIPPED" as const/);
});

test("grade verification email helpers require the authenticated demo state and fail closed for demo principals", () => {
  assert.match(helper, /isDemo: boolean/);
  assert.match(helper, /isDemo: input\.isDemo/);
  const endpoint = read("src/app/api/teacher/subjects/[subjectId]/email-verified/route.ts");
  assert.match(endpoint, /teacher\.isDemo/);
  assert.match(endpoint, /isDemo: teacher\.isDemo/);
  assert.doesNotMatch(endpoint, /\bprisma\./);
  const subjectRoute = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  assert.match(subjectRoute, /emailVerifiedGradeNotifications\(\{[\s\S]*?isDemo: teacher\.isDemo/);
});

test("selected delivery validation is performed against the current verified enrollment set inside the helper", () => {
  assert.match(helper, /gradeStatus: "VERIFIED"/);
  assert.match(helper, /verificationAt: subject\.verifiedAt/);
  assert.match(helper, /selectedIds && deliveries\.length !== selectedIds\.size/);
  assert.match(helper, /One or more selected students are not enrolled in this class/);
  const endpoint = read("src/app/api/teacher/subjects/[subjectId]/email-verified/route.ts");
  assert.doesNotMatch(endpoint, /prisma\.enrollment/);
});
