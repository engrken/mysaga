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
