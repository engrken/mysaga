const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const routes = [
  ["src/app/api/submissions/upload-url/route.ts", "prepared.data.input.fileSize"],
  ["src/app/api/teacher/activities/attachment-upload-url/route.ts", "prepared.data.fileSize"],
  ["src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts", "prepared.data.fileSize"],
  ["src/app/api/lms/quizzes/[id]/response-upload-url/route.ts", "prepared.data.fileSize"],
  ["src/app/api/lms/classes/[classId]/content-images/route.ts", "prepared.data.fileSize"],
  ["src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts", "prepared.data.fileSize"],
];

test("every private R2 presigned PUT signs the exact declared content length", () => {
  for (const [relativePath, expectedSize] of routes) {
    const source = fs.readFileSync(path.join(root, relativePath), "utf8");
    assert.ok(
      source.includes("ContentLength: " + expectedSize + ","),
      relativePath + " must bind the approved byte length to PutObjectCommand",
    );
    assert.ok(
      source.includes('signableHeaders: new Set(["content-type", "content-disposition", "content-length"])'),
      relativePath + " must include content-length in the SigV4 signed headers",
    );
  }
});


test("all private R2 upload URL mutations enforce same-origin and bounded JSON bodies", () => {
  for (const relativePath of [
    "src/app/api/submissions/upload-url/route.ts",
    "src/app/api/teacher/activities/attachment-upload-url/route.ts",
    "src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts",
    "src/app/api/lms/quizzes/[id]/response-upload-url/route.ts",
    "src/app/api/lms/classes/[classId]/content-images/route.ts",
    "src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts",
  ]) {
    const source = fs.readFileSync(path.join(root, relativePath), "utf8");
    assert.match(source, /isCrossOriginMutation\(request\)/, relativePath + " must reject cross-origin upload URL creation");
    assert.match(source, /readJsonBodyLimited\(request, (?:MAX_UPLOAD_URL_REQUEST_BYTES|MAX_REQUEST_BYTES)\)/, relativePath + " must bound the streamed request body");
    assert.doesNotMatch(source, /request\.json\(/, relativePath + " must not use unbounded request.json()");
  }
});

test("content image deletion rejects cross-origin mutation requests", () => {
  const source = fs.readFileSync(path.join(root, "src/app/api/lms/classes/[classId]/content-images/route.ts"), "utf8");
  assert.match(source, /DELETE\(request: Request[\s\S]*?isCrossOriginMutation\(request\)/);
});

test("class-scoped R2 upload authorization is bound to the signed session generation", () => {
  for (const relativePath of [
    "src/app/api/teacher/activities/attachment-upload-url/route.ts",
    "src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts",
    "src/app/api/lms/quizzes/[id]/response-upload-url/route.ts",
    "src/app/api/lms/classes/[classId]/content-images/route.ts",
  ]) {
    const source = fs.readFileSync(path.join(root, relativePath), "utf8");
    assert.match(source, /(?:withSchoolPrincipalContextTransaction|withPublishedStudentQuizTransaction)/, relativePath + " must use the locked school-principal transaction");
    if (relativePath.includes("response-upload-url")) {
      assert.match(source, /withPublishedStudentQuizTransaction\(quizId, student/, relativePath + " must keep published-quiz access and attempt checks in one transaction");
    } else {
      assert.match(source, /sessionVersion:\s*(?:teacher|access\.teacher)\.sessionVersion/, relativePath + " must bind the signed session generation");
    }
    assert.doesNotMatch(source, /import\s*\{\s*prisma\s*\}\s*from\s*["']@\/lib\/prisma["']/, relativePath + " must not use root Prisma for class authorization");
  }
});
