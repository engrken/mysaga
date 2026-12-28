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

test("tenant review endpoint revalidates administrators and school lifecycle for reads and decisions", () => {
  const route = fs.readFileSync(
    "src/app/api/tenant-management/schools/[schoolId]/student-directory-requests/route.ts",
    "utf8"
  );
  assert.match(route, /requireSchoolAdmin\\(schoolId\\)/);
  assert.equal((route.match(/withDirectoryRequestAdminTransaction\\(/g) || []).length, 2);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /isSchoolAdmin: true/);
  assert.match(route, /SCHOOL_ADMIN_ACCESS_REVOKED/);
  assert.match(route, /TENANT_MANAGER_ACCESS_REVOKED/);
  assert.match(route, /configuredTenantManagerEmail\\(\\)/);
  assert.match(route, /FOR SHARE/);
  assert.match(route, /lockActiveSchool/);
  assert.match(route, /subscriptionStatus !== "ACTIVE"/);

  assert.match(route, /REVIEW_REQUEST_BODY_LIMIT = 2_048/);
  assert.match(route, /readJsonBodyLimited\\(request, REVIEW_REQUEST_BODY_LIMIT\\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /status: 413/);
  assert.doesNotMatch(route, /request\\.json\\(\\)/);

  assert.match(route, /FROM "StudentDirectoryRequest"[\\s\\S]*?FOR UPDATE/);
  assert.match(route, /status: "REJECTED"/);
  assert.match(route, /status: "APPROVED"/);
  assert.match(route, /pg_advisory_xact_lock/);
  assert.ok(route.includes("student-directory-import:${schoolId}"));
  const removal = fs.readFileSync(
    "src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts",
    "utf8"
  );
  assert.ok(removal.includes("student-directory-import:${schoolId}"),
    "Roster archive and request approval must serialize on the shared school directory-write lock.");
  const removalAdvisoryLock = removal.indexOf("pg_advisory_xact_lock");
  const removalDirectoryLock = removal.indexOf('FROM "StudentDirectory"', removalAdvisoryLock);
  assert.ok(removalAdvisoryLock >= 0 && removalDirectoryLock > removalAdvisoryLock);
  assert.match(route, /FROM "StudentDirectory"[\\s\\S]*?FOR UPDATE/);
  assert.match(route, /FROM "User"[\\s\\S]*?FOR SHARE/);
  assert.match(route, /FROM "StudentSchoolRemoval"[\\s\\S]*?FOR SHARE/);
  const directoryConflictStart = route.indexOf("const directoryConflicts = await transaction.$queryRaw");
  const removalConflictStart = route.indexOf("const activeRemovals = await transaction.$queryRaw");
  const accountConflictStart = route.indexOf("const accountConflicts = await transaction.$queryRaw");
  assert.ok(
    directoryConflictStart >= 0 &&
    removalConflictStart > directoryConflictStart &&
    accountConflictStart > removalConflictStart,
    "Directory approval must lock StudentDirectory, then StudentSchoolRemoval, then User."
  );
  assert.match(route, /transaction\\.studentDirectory\\.create/);
  assert.match(route, /transaction\\.auditEvent\\.create/);
  assert.match(route, /reviewedById: admin\\.id/);
  assert.doesNotMatch(route, /prisma\\.(studentDirectoryRequest|studentDirectory|user)\\./);
});

test("registration and tenant roster expose the request workflow without bypassing normal registration", () => {
  const register = fs.readFileSync("src/app/register/page.tsx", "utf8");
  const roster = fs.readFileSync("src/components/TenantRoster.tsx", "utf8");
  assert.match(register, /StudentDirectoryRequestForm/);
  assert.match(register, /studentDirectoryLookup === "matched"/);
  assert.match(roster, /StudentDirectoryRequestPanel/);
});
