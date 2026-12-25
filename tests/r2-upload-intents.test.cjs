const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const uploadRoutes = [
  "src/app/api/submissions/upload-url/route.ts",
  "src/app/api/teacher/activities/attachment-upload-url/route.ts",
  "src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts",
  "src/app/api/lms/quizzes/[id]/response-upload-url/route.ts",
  "src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts",
  "src/app/api/lms/classes/[classId]/content-images/route.ts"
];

test("all six R2 upload issuers register an intent and share the per-account upload throttle", () => {
  for (const file of uploadRoutes) {
    const route = read(file);
    assert.match(route, /createR2UploadIntent/, file + " must persist its signed-upload intent");
    assert.match(route, /r2-upload:/, file + " must use the account-wide R2 upload throttle");
    assert.match(route, /getSignedUrl/, file + " must keep the presigned upload");
  }
});

test("deterministic Content Canvas upload retries reuse only an identical pending intent", () => {
  const helper = read("src/lib/r2-upload-intents.ts");
  assert.match(helper, /existing\.status === "PENDING"/);
  assert.match(helper, /existing\.actorId === input\.actorId/);
  assert.match(helper, /existing\.schoolId === input\.schoolId/);
  assert.match(helper, /existing\.contextId \?\? null/);
  assert.match(helper, /existing\.expectedBytes === expectedBytes/);
  assert.match(helper, /existing\.bucketName === location\.bucketName/);
  assert.match(helper, /existing\.storageEndpoint === location\.endpoint/);
  assert.match(helper, /status: "PENDING",[\s\S]*?updateMany/);
});

test("database save paths commit R2 intents in the same transaction as their references", () => {
  const assignment = read("src/app/api/submissions/route.ts");
  const teacher = read("src/app/api/teacher/activities/route.ts");
  const lesson = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  const quiz = read("src/app/api/lms/quizzes/[id]/attempt/route.ts");
  const chat = read("src/app/api/class-chats/[subjectId]/messages/route.ts");

  for (const [name, source] of [
    ["assignment submission", assignment],
    ["teacher activity attachment and inline image", teacher],
    ["LMS lesson attachment and inline image", lesson],
    ["quiz response", quiz],
    ["class chat message", chat]
  ]) {
    assert.match(source, /commitR2UploadIntents\(tx/, name + " must commit the matching intent transactionally");
  }
  assert.match(chat, /prisma\.\$transaction\(async tx =>/, "class chat message and ledger commit must share a transaction");
  assert.match(quiz, /verifiedQuizUploads/, "quiz attachments must be checked against actual object metadata before intent commit");
});

test("quiz finalization preserves previously committed answer attachments", () => {
  const submit = read("src/app/api/lms/quizzes/[id]/submit/route.ts");
  assert.match(submit, /if \(existing\) \{[\s\S]*?tx\.lmsQuizResponse\.update\([\s\S]*?data: \{ isCorrect: result\.isCorrect, pointsEarned: result\.pointsEarned \}/);
  assert.doesNotMatch(submit, /studentAnswerJson: jsonValue\(answers/);
});

test("all route-level object deletion paths now queue reference-aware cleanup", () => {
  const deletionPaths = [
    "src/app/api/submissions/route.ts",
    "src/app/api/teacher/activities/route.ts",
    "src/app/api/lms/classes/[classId]/activities/route.ts",
    "src/app/api/lms/quizzes/[id]/attempt/route.ts",
    "src/app/api/class-chats/[subjectId]/messages/route.ts"
  ];
  for (const file of deletionPaths) {
    const source = read(file);
    assert.match(source, /scheduleR2UploadIntentDeletion/, file + " must queue cleanup");
    assert.doesNotMatch(source, /DeleteObjectCommand/, file + " must not delete R2 inline");
  }
  for (const file of [
    "src/app/api/class-chats/[subjectId]/attachments/discard/route.ts",
    "src/app/api/lms/classes/[classId]/content-images/route.ts"
  ]) {
    const source = read(file);
    assert.match(source, /discardR2UploadIntent/, file + " must schedule explicit discard");
    assert.doesNotMatch(source, /DeleteObjectCommand/, file + " must not delete R2 inline");
  }
});

test("the reconciler serializes deletion with commits and checks every supported reference store", () => {
  const helper = read("src/lib/r2-upload-intents.ts");
  assert.match(helper, /FOR UPDATE/, "intent row must be locked before deletion");
  assert.match(helper, /commitR2UploadIntents/, "commit helper must serialize through the same ledger row");
  assert.match(helper, /CLEANUP_GRACE_MS = 24 \* 60 \* 60 \* 1000/);
  assert.ok(helper.includes('"uploadExpiresAt" + INTERVAL'));
  assert.ok(helper.includes("GREATEST("));
  assert.match(helper, /activitySubmissionFile\.findFirst/);
  assert.match(helper, /classActivityAttachment\.findFirst/);
  assert.match(helper, /lmsLessonAttachment\.findFirst/);
  assert.match(helper, /classChatMessage\.findFirst/);
  assert.match(helper, /"LmsQuizResponse"/);
  assert.match(helper, /"ActivitySubmission"/);
  assert.match(helper, /MANUAL_REVIEW/);
  assert.match(helper, /getR2StorageLocation/);
  assert.match(helper, /status: "DELETING"/);
  assert.match(helper, /status: "DELETED"/);
});

test("legacy references are backfilled without guessing a deletion destination", () => {
  const migration = read("prisma/migrations/20261226000100_r2_upload_intents/migration.sql");
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /model R2UploadIntent/);
  assert.match(migration, /"isLegacy" BOOLEAN NOT NULL DEFAULT false/);
  assert.match(migration, /'COMMITTED', true/);
  assert.match(migration, /ON CONFLICT \("fileKey"\) DO NOTHING/);
  assert.match(migration, /"LmsQuizResponse"/);
  assert.match(migration, /AS attachment\\(att\\)/);
  assert.match(migration, /"ClassChatMessage"/);
});

test("the reconciliation endpoint is isolated, manual-only, bounded and disabled by default", () => {
  const route = read("src/app/api/cron/r2-upload-intents/route.ts");
  const env = read(".env.example");
  const vercel = read("vercel.json");
  assert.match(route, /R2_UPLOAD_CLEANUP_SECRET/);
  assert.match(route, /R2_UPLOAD_CLEANUP_ENABLED !== "true"/);
  assert.match(route, /DELETE_UNREFERENCED_R2_UPLOADS/);
  assert.match(route, /limit: z\.number\(\)\.int\(\)\.min\(1\)\.max\(5\)/);
  assert.match(env, /R2_UPLOAD_CLEANUP_ENABLED=false/);
  assert.doesNotMatch(vercel, /r2-upload-intents/, "R2 cleanup must not be scheduled automatically");
});
