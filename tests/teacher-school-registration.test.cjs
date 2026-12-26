const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const code = fs.readFileSync(path.join(__dirname, "../src/lib/teacher-school-registration.ts"), "utf8");
const js = ts.transpileModule(code, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
} }).outputText;
const mod = { exports: {} };
new Function("exports", "module", js)(mod.exports, mod);
const { normalizeTeacherSchoolName, resolveTeacherSchoolTarget } = mod.exports;

test("selecting an existing school joins by its school ID", () => {
  assert.deepEqual(resolveTeacherSchoolTarget("school-abc", undefined), { kind: "existing", schoolId: "school-abc" });
  assert.deepEqual(resolveTeacherSchoolTarget(" school-abc ", ""), { kind: "existing", schoolId: "school-abc" });
});

test("not listed schools require a valid new school name", () => {
  assert.deepEqual(resolveTeacherSchoolTarget(undefined, " Filamer   Christian University "),
    { kind: "new", schoolName: "Filamer Christian University" });
  assert.equal(normalizeTeacherSchoolName("  State\n College   of   Technology  "), "State College of Technology");
});

test("school mode must be exclusive to prevent duplicate schools", () => {
  assert.equal(resolveTeacherSchoolTarget("school-abc", "Another School"), null);
  assert.equal(resolveTeacherSchoolTarget("", ""), null);
  assert.equal(resolveTeacherSchoolTarget(undefined, "  "), null);
  assert.equal(resolveTeacherSchoolTarget("  ", undefined), null);
});

test("invalid new school names are rejected and existing school IDs cannot be fabricated from names", () => {
  assert.equal(resolveTeacherSchoolTarget("", "A"), null);
  assert.equal(resolveTeacherSchoolTarget("", "School".repeat(33)), null);
  assert.deepEqual(resolveTeacherSchoolTarget("", "ABC School"), { kind: "new", schoolName: "ABC School" });
});

test("public account registration scopes prechecks, OTP, tenant creation, account creation and roster linking", () => {
  const route = fs.readFileSync(path.join(__dirname, "../src/app/api/auth/register/route.ts"), "utf8");
  const context = fs.readFileSync(path.join(__dirname, "../src/lib/tenant-context.ts"), "utf8");
  const core = fs.readFileSync(path.join(__dirname, "../src/lib/tenant-context-core.ts"), "utf8");

  assert.ok(route.includes("withPublicAccountRegistrationReadContextTransaction"));
  assert.ok(route.includes("withPublicAccountRegistrationContextInTransaction"));
  assert.ok(route.includes("withPublicEmailChallengeContextInTransaction"));
  assert.ok(route.includes("withPublicTenantInvitationContextInTransaction"));
  assert.ok(route.includes("accountTx.tenantInvitation.updateMany"));
  assert.ok(route.includes("tokenHash: invitation.tokenHash"));
  assert.ok(route.includes("acceptedAt: null"));
  assert.ok(route.includes("expiresAt: { gt: new Date() }"));
  assert.ok(route.includes('if (claimed.count !== 1) throw new Error("INVITATION_EXPIRED")'));
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("sessionVersion: user.sessionVersion"));
  assert.ok(route.includes("accountTx.school.create"));
  assert.ok(route.includes("accountTx.user.create"));
  assert.ok(route.includes("withPublicAccountRegistrationUserContextInTransaction"));
  assert.ok(route.includes("registrationUserTx.enrollment.updateMany"));
  assert.ok(route.includes("accountTx.$queryRaw"));
  assert.ok(route.includes("SCHOOL_SLUG_ALREADY_EXISTS"));

  for (const model of ["school", "user", "studentDirectory", "studentSchoolRemoval", "tenantInvitation", "enrollment"]) {
    assert.equal(route.includes(`prisma.${model}.`), false,
      "Public account registration must not use root Prisma model access for " + model + ".");
  }
  assert.ok(route.includes("prisma.$transaction"),
    "The existing registration transaction boundary must be retained.");

  for (const setting of [
    "publicAccountRegistrationSchoolId",
    "publicAccountRegistrationRole",
    "publicAccountRegistrationEmail",
    "publicAccountRegistrationStudentNumber",
    "publicAccountRegistrationFacultyId",
    "publicAccountRegistrationSchoolName",
    "publicAccountRegistrationSchoolSlug",
    "publicAccountRegistrationUserId"
  ]) assert.ok(context.includes(setting));
  for (const setting of [
    "app.current_public_account_registration_school_id",
    "app.current_public_account_registration_role",
    "app.current_public_account_registration_email",
    "app.current_public_account_registration_student_number",
    "app.current_public_account_registration_faculty_id",
    "app.current_public_account_registration_school_name",
    "app.current_public_account_registration_school_slug",
    "app.current_public_account_registration_user_id"
  ]) assert.ok(core.includes(setting));
  assert.ok(context.includes('SET TRANSACTION READ ONLY'));

  const nameLock = route.indexOf("hashtext(${normalizedSchoolName.toLowerCase()})");
  const slugLock = route.indexOf("hashtext(${resolvedNewSchoolSlug})");
  const schoolCreate = route.indexOf("accountTx.school.create");
  assert.ok(nameLock >= 0 && slugLock > nameLock && schoolCreate > slugLock,
    "New-school name and slug locks must precede school creation in the same transaction.");
  assert.ok(route.includes("registrationScope.newSchoolSlug = resolvedNewSchoolSlug"));
});

test("new school slug selector is fixed before the final create transaction", () => {
  const route = fs.readFileSync(path.join(__dirname, "../src/app/api/auth/register/route.ts"), "utf8");
  const preflight = route.indexOf("const targetCheck = await withPublicAccountRegistrationReadContextTransaction");
  const slugSelect = route.indexOf("resolvedNewSchoolSlug = `${newSchoolIdentity!.slug}-${registrationSchoolId.slice(0, 8).toLowerCase()}`");
  const transaction = route.indexOf("const user = await prisma.$transaction");
  assert.ok(preflight >= 0 && slugSelect > preflight && transaction > slugSelect);
  assert.ok(route.includes("const identity = { ...newSchoolIdentity, slug: resolvedNewSchoolSlug }"));
});

test("existing Enrollment linking is bound to the exact newly created User ID", () => {
  const route = fs.readFileSync(path.join(__dirname, "../src/app/api/auth/register/route.ts"), "utf8");
  const helper = fs.readFileSync(path.join(__dirname, "../src/lib/tenant-context.ts"), "utf8");
  const core = fs.readFileSync(path.join(__dirname, "../src/lib/tenant-context-core.ts"), "utf8");

  assert.ok(route.includes("withPublicAccountRegistrationUserContextInTransaction"));
  assert.ok(route.includes("created.id"));
  assert.ok(route.includes("registrationUserTx.enrollment.updateMany"));
  assert.ok(helper.includes("TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationUserId"));
  assert.ok(core.includes("app.current_public_account_registration_user_id"));
});
