import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("submission downloads revalidate the teacher or student inside one school-principal transaction", () => {
  const route = read("src/app/api/submissions/download/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /\{ id: user\.id, schoolId: user\.schoolId, role: user\.role \}/);
  assert.match(route, /tx\.activitySubmissionFile\.findFirst/);
  assert.match(route, /tx\.activitySubmission\.findFirst/);
  assert.match(route, /canDownloadSubmissionFile/);
  assert.doesNotMatch(route, /import \{ prisma \} from/);
  assert.doesNotMatch(route, /prisma\.(activitySubmissionFile|activitySubmission)\./);
  assert.ok(route.indexOf("const fileRecord = await withSchoolPrincipalContextTransaction") < route.indexOf("const signedUrl = await getSignedUrl"));
});

test("lesson attachment and prerequisite reads share one school-principal transaction before R2 access", () => {
  const route = read("src/app/api/lms/lesson-attachments/[id]/download/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /\{ id: user\.id, schoolId: user\.schoolId, role: user\.role \}/);
  assert.match(route, /tx\.lmsLessonAttachment\.findFirst/);
  assert.match(route, /tx\.lmsLessonProgress\.findUnique/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /import \{ prisma \} from/);
  assert.doesNotMatch(route, /prisma\.(lmsLessonAttachment|lmsLessonProgress)\./);
  assert.ok(route.indexOf("withSchoolPrincipalContextTransaction") < route.indexOf("const object = await telemetry.measureStage(\"provider\", () => getR2Client().send"));
});
