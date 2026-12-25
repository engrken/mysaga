const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const helperSource = fs.readFileSync(path.join(__dirname, "../src/lib/student-directory-request.ts"), "utf8");
const compiled = ts.transpileModule(helperSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exportsObject = {};
new Function("exports", compiled)(exportsObject);
const { normalizeStudentDirectoryRequest, studentDirectoryRequestBinding } = exportsObject;

test("normalizes student-directory request identity and defaults section", () => {
  const input = normalizeStudentDirectoryRequest({
    schoolId: " school-1 ", studentNumber: "  ece-001 ", fullName: "  Juan   Aboy Dela Cruz ",
    email: " JUAN@EXAMPLE.COM ", courseProgram: " BS   Electronics Engineering ",
    yearLevel: " 1st   Year ", section: " "
  });
  assert.deepEqual(input, {
    schoolId: "school-1", studentNumber: "ECE-001", fullName: "Juan Aboy Dela Cruz",
    email: "juan@example.com", courseProgram: "BS Electronics Engineering", yearLevel: "1st Year", section: "A"
  });
});

test("email verification binding covers every field stored in the request", () => {
  const input = normalizeStudentDirectoryRequest({
    schoolId: "school-1", studentNumber: "001", fullName: "Juan Dela Cruz",
    email: "juan@example.com", courseProgram: "BSECE", yearLevel: "1st Year", section: "A"
  });
  assert.deepEqual(studentDirectoryRequestBinding(input), [
    "student-directory-request", "school-1", "001", "Juan Dela Cruz",
    "juan@example.com", "BSECE", "1st Year", "A"
  ]);
});

test("public request endpoint verifies email and stores a pending request, not an account or directory record", () => {
  const route = fs.readFileSync("src/app/api/auth/student-directory-request/route.ts", "utf8");
  assert.match(route, /consumeEmailChallenge/);
  assert.match(route, /issueEmailChallenge/);
  assert.match(route, /findPublicStudentDirectoryRequestCandidate/);
  assert.match(route, /withPublicStudentIdentityContextTransaction/);
  assert.match(route, /withPublicEmailChallengeContextInTransaction/);
  assert.match(route, /studentDirectoryRequest\.create/);
  assert.doesNotMatch(route, /\bprisma\./);
  assert.doesNotMatch(route, /tx\.studentDirectory\.create/);
  assert.doesNotMatch(route, /tx\.user\.create/);
});

test("tenant review endpoint is school-scoped and approval creates a directory entry transactionally", () => {
  const route = fs.readFileSync("src/app/api/tenant-management/schools/[schoolId]/student-directory-requests/route.ts", "utf8");
  assert.match(route, /requireSchoolAdmin\(schoolId\)/);
  assert.match(route, /where: \{ id: parsed\.data\.requestId, schoolId, status: "PENDING" \}/);
  assert.match(route, /tx\.studentDirectory\.create/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.match(route, /reviewedById: admin\.id/);
});

test("registration and tenant roster expose the request workflow without bypassing normal registration", () => {
  const register = fs.readFileSync("src/app/register/page.tsx", "utf8");
  const roster = fs.readFileSync("src/components/TenantRoster.tsx", "utf8");
  assert.match(register, /StudentDirectoryRequestForm/);
  assert.match(register, /studentDirectoryLookup === "matched"/);
  assert.match(roster, /StudentDirectoryRequestPanel/);
});


test("public student registration-name lookup uses exact read-only identity context", () => {
  const route = fs.readFileSync("src/app/api/auth/student-registration-name/route.ts", "utf8");
  const context = fs.readFileSync("src/lib/tenant-context.ts", "utf8");
  const core = fs.readFileSync("src/lib/tenant-context-core.ts", "utf8");

  assert.match(route, /findPublicStudentRegistrationNameCandidate/);
  assert.match(route, /checkAuthThrottle/);
  assert.doesNotMatch(route, /\bprisma\./);

  const helperStart = context.indexOf("export async function findPublicStudentRegistrationNameCandidate");
  const helperEnd = context.indexOf("\n}", helperStart) + 2;
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = context.slice(helperStart, helperEnd);
  assert.match(helper, /purpose: "registration-name"/);
  assert.match(helper, /withPublicStudentIdentityReadOnlyContextTransaction/);
  assert.match(helper, /schoolId_studentNumber/);
  assert.match(helper, /select: \{ fullName: true, email: true \}/);
  assert.match(helper, /profile\.email\.trim\(\)\.toLowerCase\(\) !== normalized\.email/);
  assert.match(helper, /return \{ fullName: profile\.fullName \}/);
  assert.doesNotMatch(helper, /findMany/);
  assert.match(context, /purpose !== "registration-name"/);
  assert.ok(core.includes("app.current_public_student_identity_purpose"));
  assert.ok(core.includes("app.current_public_student_identity_school_id"));
  assert.ok(core.includes("app.current_public_student_identity_student_number"));
  assert.ok(core.includes("app.current_public_student_identity_email"));
});
