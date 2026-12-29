import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isCrossOriginMutation } from "../src/lib/request-origin.ts";

const url = "https://my.sagaportal.online/api/teacher/scores";

test("allows same-origin browser mutations", () => {
  const request = new Request(url, {
    method: "POST",
    headers: { origin: "https://my.sagaportal.online", "sec-fetch-site": "same-origin" },
  });
  assert.equal(isCrossOriginMutation(request), false);
});

test("rejects a same-site sibling-subdomain mutation", () => {
  const request = new Request(url, {
    method: "POST",
    headers: { origin: "https://untrusted.sagaportal.online", "sec-fetch-site": "same-site" },
  });
  assert.equal(isCrossOriginMutation(request), true);
});

test("rejects cross-site and same-site Fetch Metadata when Origin is absent", () => {
  for (const site of ["cross-site", "same-site"]) {
    const request = new Request(url, { method: "POST", headers: { "sec-fetch-site": site } });
    assert.equal(isCrossOriginMutation(request), true);
  }
});

test("allows non-browser service calls without browser metadata and ignores safe methods", () => {
  assert.equal(isCrossOriginMutation(new Request(url, { method: "POST" })), false);
  assert.equal(isCrossOriginMutation(new Request(url, {
    method: "GET", headers: { origin: "https://untrusted.sagaportal.online" },
  })), false);
});

test("Next.js API proxy applies the origin check and retains the demo guard", () => {
  const proxy = readFileSync(new URL("../src/proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /isCrossOriginMutation\(request\)/);
  assert.match(proxy, /payload\.demo === true/);
  assert.match(proxy, /matcher: \["\/api\/:path\*"\]/);
});

test("sensitive JSON routes use explicit streamed byte caps", () => {
  const routes = [
    ["../src/app/api/auth/login/route.ts", /readJsonBodyLimited\(request, 16 \* 1024\)/],
    ["../src/app/api/auth/register/route.ts", /readJsonBodyLimited\(request, 16 \* 1024\)/],
    ["../src/app/api/auth/forgot-password/route.ts", /readJsonBodyLimited\(request, 4 \* 1024\)/],
    ["../src/app/api/auth/reset-password/route.ts", /readJsonBodyLimited\(request, 4 \* 1024\)/],
    ["../src/app/api/auth/demo/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/auth/class-invitation/route.ts", /readJsonBodyLimited\(request, 2048\)/],
    ["../src/app/api/auth/class-invitation/join/route.ts", /readJsonBodyLimited\(request, 4096\)/],
    ["../src/app/api/auth/student-registration-name/route.ts", /readJsonBodyLimited\(request, 2048\)/],
    ["../src/app/api/auth/student-directory-request/route.ts", /readJsonBodyLimited\(request, 4096\)/],
    ["../src/app/api/quick-check/route.ts", /readJsonBodyLimited\(request, 4 \* 1024\)/],
    ["../src/app/api/profile/password/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/profile/email-change/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/profile/security-otp/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/profile/route.ts", /readJsonBodyLimited\(request, MAX_PROFILE_REQUEST_BYTES\)/],
    ["../src/app/api/school-announcements/route.ts", /readJsonBodyLimited\(request, MAX_ANNOUNCEMENT_REQUEST_BYTES\)/],
    ["../src/app/api/teacher/scores/route.ts", /readJsonBodyLimited\(request, 2048\)/],
    ["../src/app/api/lms/live-quiz/join/route.ts", /readJsonBodyLimited\(request, 2048\)/],
    ["../src/app/api/lms/lessons/[id]/progress/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/lms/quizzes/[id]/answer-release/route.ts", /readJsonBodyLimited\(request, 2048\)/],
    ["../src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts", /readJsonBodyLimited\(request, 16 \* 1024\)/],
    ["../src/app/api/lms/quizzes/[id]/submit/route.ts", /readJsonBodyLimited\(request, 4 \* 1024\)/],
    ["../src/app/api/teacher/subjects/[subjectId]/bulk-scores/route.ts", /readJsonBodyLimited\(request, 2 \* 1024 \* 1024\)/],
  ];

  for (const [path, pattern] of routes) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, pattern, path);
  }
});


test("public quick-check keeps OTP consumption and grade reads in one school identity transaction", () => {
  const route = readFileSync(new URL("../src/app/api/quick-check/route.ts", import.meta.url), "utf8");
  assert.match(route, /readJsonBodyLimited\(request, 4 \* 1024\)/);
  assert.match(route, /withPublicStudentQuickCheckContextTransaction/);
  assert.match(route, /withPublicEmailChallengeContextInTransaction/);
  assert.match(route, /emailChallengeBindingHash\(binding\)/);
  assert.match(route, /challengeTx => consumeEmailChallenge/);
  assert.match(route, /tx\.enrollment\.findMany/);
  assert.doesNotMatch(route, /prisma\.(studentSchoolRemoval|studentDirectory|user|enrollment)\./);
});


test("public student-directory requests bind preflight, OTP consumption and creation to one school identity", () => {
  const route = readFileSync(new URL("../src/app/api/auth/student-directory-request/route.ts", import.meta.url), "utf8");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.match(route, /withPublicStudentDirectoryRequestContextTransaction/);
  assert.match(route, /withPublicEmailChallengeContextInTransaction/);
  assert.match(route, /emailChallengeBindingHash\(binding\)/);
  assert.match(route, /challengeTx => consumeEmailChallenge/);
  assert.match(route, /tx\.studentDirectoryRequest\.create/);
  assert.match(route, /\{ readOnly: true \}/);
  assert.doesNotMatch(route, /prisma\./);
  assert.match(context, /publicStudentDirectoryRequestSchoolId/);
  assert.match(context, /publicStudentDirectoryRequestNumber/);
  assert.match(context, /publicStudentDirectoryRequestEmail/);
});

test("public class invitation preview uses the exact token-hash read capability", () => {
  const route = readFileSync(new URL("../src/app/api/auth/class-invitation/route.ts", import.meta.url), "utf8");
  assert.match(route, /findPublicClassInvitation\(digest\)/);
  assert.doesNotMatch(route, /prisma\./);
});


test("LMS answer-release mutation revalidates the teacher inside its school transaction", () => {
  const route = readFileSync(new URL("../src/app/api/lms/quizzes/[id]/answer-release/route.ts", import.meta.url), "utf8");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.lmsQuiz\.findUnique/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /tx\.lmsQuiz\.update/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.doesNotMatch(route, /prisma\./);
});


test("profile password, email-change and security-OTP operations stay inside the school principal context", () => {
  const password = readFileSync(new URL("../src/app/api/profile/password/route.ts", import.meta.url), "utf8");
  const emailChange = readFileSync(new URL("../src/app/api/profile/email-change/route.ts", import.meta.url), "utf8");
  const securityOtp = readFileSync(new URL("../src/app/api/profile/security-otp/route.ts", import.meta.url), "utf8");
  for (const [name, source] of [["password", password], ["email change", emailChange], ["security OTP", securityOtp]]) {
    assert.match(source, /withSchoolPrincipalContextTransaction/, name);
    assert.doesNotMatch(source, /prisma\./, name);
  }
  assert.ok(password.includes(String.raw`code: z.string().regex(/^\d{6}$/)`));
  assert.match(password, /tx\.securityOtp\.updateMany/);
  assert.match(password, /tx\.securityOtp\.findFirst/);
  assert.match(emailChange, /tx\.user\.findUnique/);
  assert.match(emailChange, /tx\.user\.findFirst/);
  assert.match(securityOtp, /tx\.securityOtp\.create/);
  assert.match(securityOtp, /tx\.securityOtp\.deleteMany/);
});


test("public registration-name lookup uses an exact read-only roster identity scope", () => {
  const route = readFileSync(new URL("../src/app/api/auth/student-registration-name/route.ts", import.meta.url), "utf8");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.match(route, /withPublicStudentRegistrationNameContextTransaction/);
  assert.match(route, /tx\.studentDirectory\.findUnique/);
  assert.doesNotMatch(route, /prisma\./);
  assert.match(context, /publicStudentRegistrationNameSchoolId/);
  assert.match(context, /publicStudentRegistrationNameNumber/);
  assert.match(context, /publicStudentRegistrationNameEmail/);
  assert.match(context, /SET TRANSACTION READ ONLY/);
});

test("security OTP issuance rechecks account credentials and removes only its own failed-delivery row", () => {
  const route = readFileSync(new URL("../src/app/api/profile/security-otp/route.ts", import.meta.url), "utf8");
  assert.match(route, /passwordHash: account\.passwordHash/);
  assert.match(route, /email: target/);
  assert.match(route, /select: \{ id: true \}/);
  assert.match(route, /id: issuedOtpId, userId: user\.id, purpose, target, usedAt: null/);
  assert.doesNotMatch(route, /prisma\./);
});



test("assignment upload endpoints cap JSON and verify assignment, enrollment and Drive connection under the student principal", () => {
  const submission = readFileSync(new URL("../src/app/api/submissions/route.ts", import.meta.url), "utf8");
  const uploadUrl = readFileSync(new URL("../src/app/api/submissions/upload-url/route.ts", import.meta.url), "utf8");
  const driveSession = readFileSync(new URL("../src/app/api/submissions/drive-upload-session/route.ts", import.meta.url), "utf8");
  assert.match(submission, /readJsonBodyLimited\(request, MAX_SUBMISSION_REQUEST_BYTES\)/);
  assert.match(uploadUrl, /readJsonBodyLimited\(request, MAX_UPLOAD_URL_REQUEST_BYTES\)/);
  assert.match(uploadUrl, /withSchoolPrincipalContextTransaction/);
  assert.match(uploadUrl, /tx\.classActivity\.findFirst/);
  assert.match(uploadUrl, /tx\.enrollment\.findFirst/);
  assert.match(uploadUrl, /tx\.activitySubmission\.findUnique/);
  assert.doesNotMatch(uploadUrl, /prisma\./);
  assert.match(driveSession, /readJsonBodyLimited\(request, MAX_DRIVE_SESSION_REQUEST_BYTES\)/);
  assert.match(driveSession, /withSchoolPrincipalContextTransaction/);
  assert.match(driveSession, /tx\.classActivity\.findFirst/);
  assert.match(driveSession, /tx\.enrollment\.findMany/);
  assert.match(driveSession, /tx\.activitySubmission\.findUnique/);
  assert.match(driveSession, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.ok(driveSession.includes(String.raw`regex(/^[a-z0-9][a-z0-9!#  assert.match(driveSession, /tx\.googleDriveStudentConnection\.findUnique/);^_.+-]*\/[a-z0-9]`));
  assert.ok(driveSession.includes(String.raw`replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ")`));
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.ok(context.includes(String.raw`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`));
  assert.doesNotMatch(context, /\\\\s@/);
  assert.doesNotMatch(driveSession, /prisma\./);
});





test("school invitations revalidate same-school admin or unique platform-manager authority", () => {
  const route = readFileSync(new URL("../src/app/api/tenant-management/schools/[schoolId]/invitations/route.ts", import.meta.url), "utf8");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.match(route, /withSchoolAdminAuthorityTransaction/);
  assert.match(route, /readJsonBodyLimited\(request, 4096\)/);
  assert.match(route, /readJsonBodyLimited\(request, 2048\)/);
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /tx\.tenantInvitation\.findMany/);
  assert.match(route, /tx\.tenantInvitation\.create/);
  assert.match(route, /tx\.tenantInvitation\.deleteMany/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.doesNotMatch(route, /prisma\./);
  assert.match(context, /export function withSchoolAdminAuthorityTransaction/);
  assert.match(context, /isSchoolAdmin: true/);
  assert.match(context, /withTenantManagerPrincipalContextTransaction/);
});

test("tenant manager administrator and invoice routes use the locked platform manager principal", () => {
  const administrators = readFileSync(new URL("../src/app/api/tenant-management/schools/[schoolId]/administrators/route.ts", import.meta.url), "utf8");
  const invoices = readFileSync(new URL("../src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts", import.meta.url), "utf8");
  for (const [name, source] of [["administrators", administrators], ["invoices", invoices]]) {
    assert.match(source, /withTenantManagerPrincipalContextTransaction/, name);
    assert.match(source, /isCrossOriginMutation\(request\)/, name);
    assert.doesNotMatch(source, /prisma\./, name);
  }
  assert.match(administrators, /readJsonBodyLimited\(request, 2048\)/);
  assert.match(administrators, /tx\.user\.count/);
  assert.match(administrators, /tx\.user\.updateMany/);
  assert.match(administrators, /tx\.auditEvent\.create/);
  assert.match(invoices, /readJsonBodyLimited\(request, 4096\)/);
  assert.match(invoices, /tx\.tenantInvoice\.create/);
  assert.match(invoices, /tx\.tenantInvoice\.updateMany/);
  assert.match(invoices, /tx\.tenantPayment\.create/);
  assert.match(invoices, /tx\.auditEvent\.create/);
  assert.match(invoices, /FOR UPDATE/);
});

test("Google class invitation validates the exact invite, school and roster inside a read-only transaction", () => {
  const route = readFileSync(new URL("../src/app/api/auth/google/class-invitation/route.ts", import.meta.url), "utf8");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.match(route, /readJsonBodyLimited\(request, 4096\)/);
  assert.match(route, /findPublicClassInvitation\(inviteHash\)/);
  assert.match(route, /withPublicGoogleClassInvitationRosterContextTransaction/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /tx\.studentSchoolRemoval\.findFirst/);
  assert.match(route, /tx\.studentDirectory\.findUnique/);
  assert.match(route, /tx\.user\.findFirst/);
  assert.doesNotMatch(route, /prisma\./);
  assert.match(context, /export function withPublicGoogleClassInvitationRosterContextTransaction/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicClassInvitationHash/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicClassInvitationSchoolId/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicClassInvitationStudentNumber/);
  assert.match(context, /SET TRANSACTION READ ONLY/);
});

test("platform tenant-manager dashboard and mutations revalidate the unique manager identity", () => {
  const route = readFileSync(new URL("../src/app/api/tenant-management/schools/route.ts", import.meta.url), "utf8");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.match(route, /withTenantManagerPrincipalContextTransaction/);
  assert.match(route, /readJsonBodyLimited\(request, 4096\)/);
  assert.match(route, /readJsonBodyLimited\(request, 8192\)/);
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /tx\.school\.create/);
  assert.match(route, /tx\.tenantInvitation\.create/);
  assert.match(route, /tx\.tenantPayment\.create/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.doesNotMatch(route, /prisma\./);
  assert.match(context, /export function withTenantManagerPrincipalContextTransaction/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.tenantManagerIdentity/);
  assert.match(context, /"tenantManagerEmail" = \$\{configuredEmail\}/);
  assert.match(context, /"sessionVersion" = \$\{sessionVersion\}/);
  assert.match(context, /"email" = \$\{email\}/);
  assert.match(context, /FOR SHARE/);
  assert.match(context, /SET TRANSACTION READ ONLY/);
});

test("LMS module rename is bounded and retains current teacher-principal context", () => {
  const route = readFileSync(new URL("../src/app/api/lms/classes/[classId]/modules/route.ts", import.meta.url), "utf8");
  assert.match(route, /readJsonBodyLimited\(request, MAX_MODULE_UPDATE_REQUEST_BYTES\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.lmsModule\.update/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.doesNotMatch(route, /prisma\./);
});

test("profile PATCH updates user and school metadata through a bounded principal transaction", () => {
  const route = readFileSync(new URL("../src/app/api/profile/route.ts", import.meta.url), "utf8");
  assert.match(route, /readJsonBodyLimited\(request, MAX_PROFILE_REQUEST_BYTES\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.user\.updateMany/);
  assert.match(route, /tx\.school\.update/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.doesNotMatch(route, /prisma\./);
});

test("school announcement publication is size-capped and atomically scoped with its audit", () => {
  const route = readFileSync(new URL("../src/app/api/school-announcements/route.ts", import.meta.url), "utf8");
  const post = route.slice(route.indexOf("export async function POST"));
  assert.match(post, /readJsonBodyLimited\(request, MAX_ANNOUNCEMENT_REQUEST_BYTES\)/);
  assert.match(post, /withSchoolPrincipalContextTransaction/);
  assert.match(post, /tx\.schoolAnnouncement\.create/);
  assert.match(post, /tx\.auditEvent\.create/);
  assert.doesNotMatch(post, /prisma\./);
});
