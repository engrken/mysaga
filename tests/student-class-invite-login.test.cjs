const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const read = relative => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");

test("login invitation join requires a live draft invitation and validates the school-scoped student account", () => {
  const route = read("src/app/api/auth/class-invitation/join/route.ts");
  assert.match(route, /normalizeClassJoinCode/);
  assert.match(route, /hashClassJoinCode/);
  assert.match(route, /joinCodeExpiresAt: \{ gt: new Date\(\) \}/);
  assert.match(route, /gradeStatus: "DRAFT"/);
  assert.match(route, /schoolId_email: \{ schoolId: subject\.schoolId, email: normalizedEmail \}/);
  assert.match(route, /currentUser\.role !== "STUDENT"/);
  assert.match(route, /currentUser\.schoolId !== subject\.schoolId/);
  const enrollment = read("src/lib/class-enrollment.ts");
  assert.match(enrollment, /requiredJoinCodeHash\?: string/);
  assert.match(enrollment, /subject\.joinCodeHash !== requiredJoinCodeHash/);
  assert.match(enrollment, /subject\.joinCodeExpiresAt <= new Date\(\)/);
});

test("existing student accounts must complete an invitation-bound email OTP before enrollment and session creation", () => {
  const route = read("src/app/api/auth/class-invitation/join/route.ts");
  assert.match(route, /issueEmailChallenge\(binding, normalizedEmail\)/);
  assert.match(route, /consumeEmailChallenge\(tx, binding/);
  assert.match(route, /"class-invitation-login"/);
  assert.match(route, /enrollVerifiedStudent\(stillActive\.id, verified\.schoolId, verified, verified\.id, invitationHash\)/);
  assert.match(route, /createSession\(verified, false\)/);
  assert.match(route, /enrollVerifiedStudent\(stillActive\.id, verified\.schoolId, verified, verified\.id, invitationHash\)/);
  assert.match(route, /syncGoogleChatEnrollment/);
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
  assert.ok(route.includes("joinCodeHash: inviteHash"));
  assert.ok(route.includes("joinCodeExpiresAt: { gt: now }"));
  assert.ok(route.includes('gradeStatus: "DRAFT"'));
  assert.ok(route.includes("studentSchoolRemoval.findFirst"));
  assert.ok(route.includes("studentDirectory.findUnique"));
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
