import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("R2 assignment upload authorization uses a verified student transaction and signs only after commit", () => {
  const route = read("src/app/api/submissions/upload-url/route.ts");
  assert.match(route, /MAX_REQUEST_BYTES\s*=\s*16\s*\*\s*1024/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /error\("Upload request is too large\.", 413\)/);
  assert.match(route, /error\("Enter valid upload details\.", 400\)/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.match(route, /student\.isDemo/);
  assert.match(route, /isDemo: student\.isDemo/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.classActivity\.findFirst/);
  assert.match(route, /tx\.enrollment\.findFirst/);
  assert.match(route, /tx\.activitySubmission\.findUnique/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);

  const lookupComplete = route.indexOf('if (prepared.kind === "response")');
  const providerStart = route.indexOf("const upload =");
  assert.ok(lookupComplete > 0 && providerStart > lookupComplete);
  assert.ok(route.indexOf("getSignedUrl(", providerStart) > providerStart);
  assert.match(route, /ContentLength: prepared\.data\.input\.fileSize/);
  assert.match(route, /expiresIn: 15 \* 60/);
});

test("Google Drive upload-session authorization is transaction-scoped and provider calls remain post-commit", () => {
  const route = read("src/app/api/submissions/drive-upload-session/route.ts");
  assert.match(route, /MAX_REQUEST_BYTES\s*=\s*16\s*\*\s*1024/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /error\("Upload request is too large\.", 413\)/);
  assert.match(route, /error\("Enter valid upload details\.", 400\)/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.classActivity\.findFirst/);
  assert.match(route, /tx\.enrollment\.findMany/);
  assert.match(route, /tx\.activitySubmission\.findUnique/);
  assert.match(route, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.match(route, /existingSubmission\?\.offline/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);

  const lookupComplete = route.indexOf('if (prepared.kind === "response")');
  const providerStart = route.indexOf("const token = await googleDriveStudentAccessToken");
  assert.ok(lookupComplete > 0 && providerStart > lookupComplete);
  assert.match(route, /sagaSchoolId: student\.schoolId/);
  assert.match(route, /sagaStudentId: student\.id/);
  assert.match(route, /sagaAssignmentId: prepared\.data\.activityId/);
});

test("Google Drive attachment ownership is revalidated in-tenant before Google API verification", () => {
  const route = read("src/app/api/submissions/drive-attachment/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.classActivity\.findFirst/);
  assert.match(route, /tx\.enrollment\.findMany/);
  assert.match(route, /tx\.activitySubmission\.findUnique/);
  assert.match(route, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);

  const lookupComplete = route.indexOf('if (prepared.kind === "response")');
  const providerStart = route.indexOf("const file = await getGoogleDriveStudentFile(prepared.data.connection");
  assert.ok(lookupComplete > 0 && providerStart > lookupComplete);
  assert.match(route, /properties\.sagaSchoolId !== student\.schoolId/);
  assert.match(route, /properties\.sagaStudentId !== student\.id/);
  assert.match(route, /properties\.sagaAssignmentId !== prepared\.data\.activityId/);
  assert.match(route, /properties\.sagaPurpose !== "student-assignment-submission"/);
});

test("R2 submission download checks student/teacher membership in the principal transaction and signs after commit", () => {
  const route = read("src/app/api/submissions/download/route.ts");
  assert.match(route, /isDemo: user\.isDemo/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.activitySubmissionFile\.findFirst/);
  assert.match(route, /tx\.activitySubmission\.findFirst/);
  assert.match(route, /canDownloadSubmissionFile/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);

  const lookupComplete = route.indexOf('telemetry.recordStage("lookup", lookupStartedAt)');
  const providerStart = route.indexOf("const command = new GetObjectCommand");
  const signingStart = route.indexOf("getSignedUrl(getR2Client()");
  assert.ok(lookupComplete > 0 && providerStart > lookupComplete);
  assert.ok(signingStart > providerStart);
  assert.match(route, /ResponseCacheControl: "private, no-store"/);
});

test("private Vercel Blob activity-file downloads authorize teacher/student ownership in a principal transaction", () => {
  const route = read("src/app/api/activities/files/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /isDemo: user\.isDemo/);
  assert.match(route, /tx\.classActivity\.findFirst/);
  assert.match(route, /teacherId: user\.id/);
  assert.match(route, /schoolId: user\.schoolId/);
  assert.match(route, /tx\.activitySubmission\.findMany/);
  assert.match(route, /tx\.activitySubmission\.findFirst/);
  assert.match(route, /activityEnrollmentIdentity\(user\)/);
  assert.doesNotMatch(route, /\bprisma\./);
  assert.match(route, /SchoolPrincipalContextError/);

  const lookupComplete = route.indexOf('telemetry.recordStage("lookup", lookupStartedAt)');
  const providerStart = route.indexOf('get(file.pathname, { access: "private" })');
  assert.ok(lookupComplete > 0 && providerStart > lookupComplete);
  assert.match(route, /Cache-Control.*private, no-store/);
});
