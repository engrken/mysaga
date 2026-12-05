const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("imported class-only entries can be registered in the official Student Directory", () => {
  const component = read("src/components/TenantRoster.tsx");
  const route = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  assert.match(component, /entry\.status === "CLASS_ONLY" \? "Register" : "Edit"/);
  assert.match(component, /Register student in Student Directory/);
  assert.match(component, /student must still complete normal registration and email verification/);
  assert.match(route, /const manager = await requireSchoolAdmin\(schoolId\)/);
  assert.match(route, /if \(input\.kind === "CLASS_ONLY"\)/);
  assert.match(route, /created student directory record from class roster/);
  assert.match(route, /tx\.studentDirectory\.create/);
  assert.match(route, /subject: \{ schoolId \}/);
});

test("manual verification requires a manager password and explicit school-record attestation", () => {
  const component = read("src/components/TenantRoster.tsx");
  const route = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  assert.match(component, /Verify manually/);
  assert.match(component, /I confirm that I checked the student's identity/);
  assert.match(component, /currentPassword: verificationPassword/);
  assert.match(component, /confirmedSchoolRecord: true/);
  assert.match(route, /kind: z\.literal\("VERIFY_MANUALLY"\)/);
  assert.match(route, /confirmedSchoolRecord: z\.literal\(true\)/);
  assert.match(route, /bcrypt\.compare\(input\.currentPassword, credentials\.passwordHash\)/);
  assert.match(route, /role: "STUDENT", updatedAt: new Date\(input\.updatedAt\)/);
  assert.match(route, /emailVerifiedAt: now, emailIdentityChangedAt: now/);
  assert.match(route, /manually verified student email after school-record confirmation/);
  assert.match(route, /SAGA_MANUAL_STUDENT_VERIFICATION_NOTICE_FAILED/);
  assert.match(route, /roster !== "students"/);
  assert.match(route, /passwordResetToken\.deleteMany/);
  assert.match(route, /emailChangeToken\.deleteMany/);
});

test("manual verification is separate from registration and cannot create a new account", () => {
  const component = read("src/components/TenantRoster.tsx");
  const route = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  assert.match(component, /does not create an account for a class-only or directory-only record/);
  assert.match(route, /if \(input\.kind === "VERIFY_MANUALLY"\) \{[\s\S]*?tx\.user\.findUnique/);
  assert.match(route, /if \(input\.kind === "CLASS_ONLY"\)[\s\S]*?tx\.studentDirectory\.create/);
});

test("tenant managers can create a student portal account and send a secure activation link", () => {
  const action = read("src/components/CreatePortalAccountAction.tsx");
  const roster = read("src/components/TenantRoster.tsx");
  const rosterRoute = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  const provisionRoute = read("src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts");
  const resetRoute = read("src/app/api/auth/reset-password/route.ts");
  const resetPage = read("src/app/reset-password/page.tsx");

  assert.match(roster, /CreatePortalAccountAction/);
  assert.match(roster, /mode="create"/);
  assert.match(roster, /mode="resend"/);
  assert.match(rosterRoute, /pendingActivation/);
  assert.match(rosterRoute, /PENDING_STUDENT_ACTIVATION/);
  assert.match(action, /Create Portal Account/);
  assert.match(action, /currentPassword: password/);
  assert.match(action, /confirmedSchoolRecord: true/);
  assert.match(provisionRoute, /requireSchoolAdmin/);
  assert.match(provisionRoute, /bcrypt\.compare/);
  assert.match(provisionRoute, /emailDeliveryConfigured/);
  assert.match(provisionRoute, /temporaryPasswordHash/);
  assert.match(provisionRoute, /emailIdentityChangedAt: now/);
  assert.match(provisionRoute, /tx\.\$executeRaw/);
  assert.match(provisionRoute, /upper\(btrim\(e\."studentNumber"\)\)/);
  assert.match(provisionRoute, /tx\.passwordResetToken\.create/);
  assert.match(provisionRoute, /created student portal account and issued activation link/);
  assert.match(provisionRoute, /24 \* 60 \* 60 \* 1000/);
  assert.match(resetRoute, /acknowledgedPrivacyNotice/);
  assert.match(resetRoute, /acknowledgedTerms/);
  assert.match(resetRoute, /privacyNoticeAcceptedAt: now/);
  assert.match(resetRoute, /emailVerifiedAt: now/);
  assert.match(resetPage, /Terms of Service/);
  assert.match(resetPage, /Privacy Notice/);
  assert.match(resetPage, /Activate student account/);
});
