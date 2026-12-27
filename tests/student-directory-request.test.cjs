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
  assert.match(route, /studentDirectoryRequest\.create/);
  assert.doesNotMatch(route, /tx\.studentDirectory\.create/);
  assert.doesNotMatch(route, /tx\.user\.create/);
  assert.match(route, /role: "STUDENT"/);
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

test("public student-directory requests use exact read and write transaction capabilities", () => {
  const route = fs.readFileSync("src/app/api/auth/student-directory-request/route.ts", "utf8");
  const context = fs.readFileSync("src/lib/tenant-context.ts", "utf8");
  const core = fs.readFileSync("src/lib/tenant-context-core.ts", "utf8");

  assert.ok(route.includes("withPublicStudentDirectoryRequestReadContextTransaction"));
  assert.ok(route.includes("withPublicStudentDirectoryRequestContextInTransaction"));
  assert.ok(route.includes("withPublicEmailChallengeContextInTransaction"));
  for (const model of ["school", "studentDirectory", "user", "studentDirectoryRequest"]) {
    assert.equal(route.includes(`prisma.${model}.`), false,
      "Public student-directory request must not use root Prisma for " + model + ".");
  }
  assert.ok(route.includes("directoryTx.studentDirectoryRequest.create"));
  assert.ok(context.includes('SET TRANSACTION READ ONLY'));
  for (const setting of [
    "publicStudentDirectoryRequestSchoolId",
    "publicStudentDirectoryRequestStudentNumber",
    "publicStudentDirectoryRequestEmail"
  ]) assert.ok(context.includes(setting));
  for (const setting of [
    "app.current_public_student_directory_request_school_id",
    "app.current_public_student_directory_request_student_number",
    "app.current_public_student_directory_request_email"
  ]) assert.ok(core.includes(setting));
});
