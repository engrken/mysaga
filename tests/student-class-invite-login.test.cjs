const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const read = relative => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");

test("login invitation join resolves only a live draft invitation and a student in that school", () => {
  const route = read("src/app/api/auth/class-invitation/join/route.ts");
  const context = read("src/lib/tenant-context.ts");
  assert.match(route, /normalizeClassJoinCode/);
  assert.match(route, /hashClassJoinCode/);
  assert.match(route, /findPublicClassInvitation\(invitationHash\)/);
  assert.match(route, /findPublicClassInvitationStudent\(subject\.schoolId, normalizedEmail\)/);
  assert.match(context, /joinCodeExpiresAt: \{ gt: new Date\(\) \}/);
  assert.match(context, /gradeStatus: "DRAFT"/);
  assert.match(context, /schoolId_email: \{ schoolId: normalizedSchoolId, email: normalizedEmail \}/);
  assert.match(route, /currentUser\.role !== "STUDENT"/);
  assert.match(route, /currentUser\.schoolId !== subject\.schoolId/);
  const enrollment = read("src/lib/class-enrollment.ts");
  assert.match(enrollment, /requiredJoinCodeHash\?: string/);
  assert.match(enrollment, /subject\.joinCodeHash !== requiredJoinCodeHash/);
  assert.match(enrollment, /subject\.joinCodeExpiresAt <= new Date\(\)/);
});

test("existing student accounts complete invitation-bound OTP and enrollment in one scoped transaction", () => {
  const route = read("src/app/api/auth/class-invitation/join/route.ts");
  const issuer = read("src/lib/class-invitation-email-verification.ts");
  assert.match(route, /issueClassInvitationEmailChallenge\(binding, normalizedEmail, scope\)/);
  assert.match(route, /consumeEmailChallenge\(challengeTx, binding/);
  assert.match(route, /"class-invitation-login"/);
  assert.match(route, /withPublicClassInvitationUserContextTransaction\(scope/);
  assert.match(route, /enrollVerifiedStudentInTransaction\(/);
  assert.match(route, /createSession\(joined\.verified, false\)/);
  assert.match(route, /syncGoogleChatEnrollment/);
  assert.match(issuer, /emailChallengeBindingHash/);
  assert.match(issuer, /emailChallengeCodeHash/);
  assert.match(issuer, /withPublicEmailChallengeContextInTransaction/);
});

test("students without a portal account continue to registration with their invitation, email, and school prefilled", () => {
  const route = read("src/app/api/auth/class-invitation/join/route.ts");
  assert.match(route, /classInvite: normalizedCode/);
  assert.match(route, /email: normalizedEmail/);
  assert.match(route, /schoolId: subject\.schoolId/);
  assert.match(route, /registrationUrl: "\/register\?"/);
  const registration = read("src/app/register/page.tsx");
  assert.match(registration, /params\.get\("classInvite"\)/);
  assert.match(registration, /params\.get\("email"\)/);
  assert.match(registration, /params\.get\("schoolId"\)/);
  assert.match(registration, /StudentDirectoryRequestForm/);
});

test("login page exposes the join form and OTP step without replacing the regular sign-in form", () => {
  const page = read("src/app/login/page.tsx");
  assert.match(page, /JOIN A CLASS/);
  assert.match(page, /Class invitation code/);
  assert.match(page, /Email address for this class/);
  assert.match(page, /\/api\/auth\/class-invitation\/join/);
  assert.match(page, /joinChallengeId/);
  assert.match(page, /joinVerificationCode/);
  assert.match(page, /Or use your SAGA credentials/);
  assert.match(page, /name="password"/);
});


test("Google-first class invitation validates the live invite, Student ID, directory and consent before OAuth", () => {
  const route = read("src/app/api/auth/google/class-invitation/route.ts");
  assert.ok(route.includes("normalizeClassJoinCode"));
  assert.ok(route.includes("findPublicGoogleClassInvitationPreflight(inviteHash, studentNumber)"));
  assert.ok(!route.includes("prisma."));
  const helper = read("src/lib/tenant-context.ts");
  const start = helper.indexOf("export async function findPublicGoogleClassInvitationPreflight(");
  const end = helper.indexOf("/** Same transaction, successively bound to the invitation", start);
  const scope = helper.slice(start, end);
  assert.ok(scope.includes("joinCodeHash: normalizedHash"));
  assert.ok(scope.includes("joinCodeExpiresAt: { gt: new Date() }"));
  assert.ok(scope.includes('gradeStatus: "DRAFT"'));
  assert.ok(scope.includes("studentTx.studentSchoolRemoval.findFirst"));
  assert.ok(scope.includes("studentTx.studentDirectory.findUnique"));
  assert.ok(route.includes("privacyAcknowledged: z.literal(true)"));
  assert.ok(route.includes("termsAcknowledged: z.literal(true)"));
  assert.ok(route.includes("CURRENT_TERMS_VERSION"));
  assert.ok(route.includes("createGoogleSignInOAuthUrl"));
  assert.ok(route.includes("export async function POST"));
  assert.ok(!route.includes('url.searchParams.get("code")'));
});

test("Google-first callback requires exact directory email and atomically enrolls the account", () => {
  const auth = read("src/lib/google-auth.ts");
  const enrollment = read("src/lib/class-enrollment.ts");
  assert.ok(auth.includes("statePayload.classInvitation"));
  assert.ok(auth.includes("directoryProfile.email.trim().toLowerCase() !== email"));
  assert.ok(auth.includes("tx.googleIdentity.upsert"));
  assert.ok(auth.includes("enrollVerifiedStudentInTransaction"));
  assert.ok(auth.includes("passwordHash: generatedPasswordHash"));
  assert.ok(auth.includes("termsOfServiceVersion: invitation.termsVersion"));
  assert.ok(enrollment.includes("export async function enrollVerifiedStudentInTransaction"));
});

test("Google-first class invitation keeps the email OTP and registration fallback available", () => {
  const page = read("src/app/login/page.tsx");
  const fallback = read("src/app/api/auth/class-invitation/join/route.ts");
  assert.ok(page.includes("Email address for this class"));
  assert.ok(page.includes("Continue with Google"));
  assert.ok(page.includes("Continue with email"));
  assert.ok(page.includes("joinStudentId"));
  assert.ok(page.includes("joinPrivacyAcknowledged"));
  assert.ok(page.includes("joinTermsAcknowledged"));
  assert.ok(page.includes('fetch("/api/auth/google/class-invitation"'));
  assert.ok(page.includes("/api/auth/class-invitation/join"));
  assert.ok(fallback.includes("studentNumber: z.string().trim().max(40).optional()"));
  assert.ok(fallback.includes('query.set("studentNumber"'));
});
