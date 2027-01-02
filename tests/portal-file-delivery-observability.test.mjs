import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createPortalFileDeliveryTelemetry,
  withPortalFileDeliveryTelemetry,
  withPortalFileUploadUrlTelemetry
} from "../src/lib/portal-performance.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("file-delivery telemetry emits one allowlisted, redacted event with bounded timing fields", () => {
  const originalInfo = console.info;
  const captured = [];
  console.info = (...args) => captured.push(args);
  try {
    const telemetry = createPortalFileDeliveryTelemetry("submission-file-download");
    const sessionStart = telemetry.startStage();
    telemetry.recordStage("session", sessionStart);
    const lookupStart = telemetry.startStage();
    telemetry.recordStage("lookup", lookupStart);
    const providerStart = telemetry.startStage();
    telemetry.recordStage("provider", providerStart);
    telemetry.setRole("STUDENT");
    telemetry.setResponse(302);
    telemetry.finish();
    telemetry.finish();
  } finally {
    console.info = originalInfo;
  }

  assert.equal(captured.length, 1, "a request must emit exactly one completion event");
  assert.equal(captured[0][0], "[saga:performance] file-delivery");
  const payload = JSON.parse(captured[0][1]);
  assert.deepEqual(Object.keys(payload).sort(), [
    "durationMs", "event", "lookupMs", "providerMs", "requestId",
    "role", "sessionMs", "outcome", "statusCode"
  ].sort());
  assert.equal(payload.event, "saga.submission_file_download");
  assert.match(payload.requestId, /^[0-9a-f-]{36}$/i);
  assert.equal(payload.role, "STUDENT");
  assert.equal(payload.outcome, "success");
  assert.equal(payload.statusCode, 302);
  for (const key of ["durationMs", "sessionMs", "lookupMs", "providerMs"]) {
    assert.equal(typeof payload[key], "number");
    assert.ok(Number.isFinite(payload[key]) && payload[key] >= 0);
  }
  assert.doesNotMatch(JSON.stringify(payload), /studentId|schoolId|classId|activityId|submissionId|attachmentId|fileKey|pathname|filename|signedUrl|email|token/i);
});

test("file-delivery telemetry classifies rejected and failed HTTP outcomes without error details", () => {
  const originalInfo = console.info;
  const captured = [];
  console.info = (...args) => captured.push(args);
  try {
    const rejected = createPortalFileDeliveryTelemetry("activity-file-download");
    rejected.setResponse(404);
    rejected.finish();

    const failed = createPortalFileDeliveryTelemetry("activity-file-download");
    failed.setResponse(503);
    failed.finish();
  } finally {
    console.info = originalInfo;
  }

  const rejectedPayload = JSON.parse(captured[0][1]);
  const failedPayload = JSON.parse(captured[1][1]);
  assert.equal(rejectedPayload.event, "saga.activity_file_download");
  assert.equal(rejectedPayload.outcome, "rejected");
  assert.equal(rejectedPayload.statusCode, 404);
  assert.equal(failedPayload.outcome, "error");
  assert.equal(failedPayload.statusCode, 503);
  assert.equal(failedPayload.role, "UNKNOWN");
});

test("private delivery routes always finalize telemetry and never log attachment or provider details", () => {
  const submission = read("../src/app/api/submissions/download/route.ts");
  const activity = read("../src/app/api/activities/files/route.ts");

  for (const [source, event] of [
    [submission, /createPortalFileDeliveryTelemetry\("submission-file-download"\)/],
    [activity, /createPortalFileDeliveryTelemetry\("activity-file-download"\)/]
  ]) {
    assert.match(source, event);
    assert.match(source, /finally\s*\{\s*telemetry\.finish\(\);?\s*\}/);
    assert.match(source, /telemetry\.recordStage\("session"/);
    assert.match(source, /telemetry\.recordStage\("lookup"/);
    assert.match(source, /telemetry\.recordStage\("provider"/);
    assert.doesNotMatch(source, /console\.(?:log|info|warn|error).*?(?:cause|fileKey|pathname|signedUrl|attachmentId|submissionId)/i);
  }
});


test("R2 upload-URL telemetry emits one allowlisted completion event for each existing route", async () => {
  const events = [
    ["submission-upload-url", "saga.submission_upload_url", "STUDENT"],
    ["activity-attachment-upload-url", "saga.activity_attachment_upload_url", "TEACHER"],
    ["lms-lesson-upload-url", "saga.lms_lesson_upload_url", "TEACHER"],
    ["lms-quiz-response-upload-url", "saga.lms_quiz_response_upload_url", "STUDENT"],
    ["lms-content-image-upload-url", "saga.lms_content_image_upload_url", "TEACHER"],
    ["class-chat-attachment-upload-url", "saga.class_chat_attachment_upload_url", "TEACHER"]
  ];
  const originalInfo = console.info;
  const captured = [];
  console.info = (...args) => captured.push(args);
  try {
    for (const [event, , role] of events) {
      const response = await withPortalFileUploadUrlTelemetry(event, async telemetry => {
        await telemetry.measureStage("session", async () => telemetry.setRole(role));
        await telemetry.measureStage("lookup", () => true);
        await telemetry.measureStage("provider", () => true);
        return new Response(null, { status: 201 });
      });
      assert.equal(response.status, 201);
    }
  } finally {
    console.info = originalInfo;
  }

  assert.equal(captured.length, events.length, "each request must emit exactly one completion event");
  for (const [index, [, expectedEvent, expectedRole]] of events.entries()) {
    assert.equal(captured[index][0], "[saga:performance] file-upload-url");
    const payload = JSON.parse(captured[index][1]);
    assert.deepEqual(Object.keys(payload).sort(), [
      "durationMs", "event", "lookupMs", "providerMs", "requestId",
      "role", "sessionMs", "outcome", "statusCode"
    ].sort());
    assert.equal(payload.event, expectedEvent);
    assert.match(payload.requestId, /^[0-9a-f-]{36}$/i);
    assert.equal(payload.role, expectedRole);
    assert.equal(payload.outcome, "success");
    assert.equal(payload.statusCode, 201);
    for (const key of ["durationMs", "sessionMs", "lookupMs", "providerMs"]) {
      assert.equal(typeof payload[key], "number");
      assert.ok(Number.isFinite(payload[key]) && payload[key] >= 0);
    }
    assert.doesNotMatch(JSON.stringify(payload), /studentId|teacherId|schoolId|classId|subjectId|quizId|attemptId|fileKey|filename|signedUrl|email|token|providerResponse/i);
  }
});

test("all six existing R2 upload-URL routes use the wrapper and preserve Content Canvas deletion", () => {
  const routes = [
    ["../src/app/api/submissions/upload-url/route.ts", "submission-upload-url"],
    ["../src/app/api/teacher/activities/attachment-upload-url/route.ts", "activity-attachment-upload-url"],
    ["../src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts", "lms-lesson-upload-url"],
    ["../src/app/api/lms/quizzes/[id]/response-upload-url/route.ts", "lms-quiz-response-upload-url"],
    ["../src/app/api/lms/classes/[classId]/content-images/route.ts", "lms-content-image-upload-url"],
    ["../src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts", "class-chat-attachment-upload-url"]
  ];

  for (const [path, event] of routes) {
    const source = read(path);
    assert.match(source, new RegExp('withPortalFileUploadUrlTelemetry\\("' + event + '"'));
    assert.match(source, /telemetry\.measureStage\("session"/);
    assert.match(source, /telemetry\.measureStage\("lookup"/);
    assert.match(source, /telemetry\.measureStage\("provider"/);
    const uploadHandler = path.includes("content-images")
      ? source.slice(0, source.indexOf("export async function DELETE"))
      : source;
    assert.doesNotMatch(uploadHandler, /console\.(?:log|info|warn|error)\s*\(/);
  }

  const contentCanvas = read("../src/app/api/lms/classes/[classId]/content-images/route.ts");
  const deleteHandler = contentCanvas.slice(contentCanvas.indexOf("export async function DELETE"));
  assert.doesNotMatch(deleteHandler, /withPortalFileUploadUrlTelemetry/);
  assert.match(contentCanvas, /withSchoolPrincipalContextTransaction/);
  assert.match(contentCanvas, /tx\.subject\.findFirst/);
  assert.doesNotMatch(contentCanvas, /\bprisma\./);
  assert.match(deleteHandler, /withSchoolPrincipalContextTransaction/);
  assert.match(deleteHandler, /tx\.subject\.findFirst/);
  assert.match(deleteHandler, /tx\.lmsLessonAttachment\.findFirst/);
  assert.match(deleteHandler, /tx\.classActivityAttachment\.findFirst/);
  assert.doesNotMatch(deleteHandler, /\bprisma\./);
  assert.ok(
    deleteHandler.indexOf("new DeleteObjectCommand") > deleteHandler.indexOf("withSchoolPrincipalContextTransaction"),
    "R2 object deletion must occur after the reference check transaction commits"
  );
  assert.match(deleteHandler, /already attached to saved learning content/);
  assert.match(deleteHandler, /SchoolPrincipalContextError/);
  assert.match(deleteHandler, /DeleteObjectCommand/);
});


test("unexpected upload-handler exceptions are finalized without logging exception details", async () => {
  const originalInfo = console.info;
  const captured = [];
  console.info = (...args) => captured.push(args);
  try {
    await assert.rejects(
      withPortalFileUploadUrlTelemetry("submission-upload-url", async () => {
        throw new Error("RAW_PROVIDER_DETAILS_must_not_enter_logs");
      }),
      /RAW_PROVIDER_DETAILS_must_not_enter_logs/
    );
  } finally {
    console.info = originalInfo;
  }

  assert.equal(captured.length, 1, "unexpected exceptions must still emit exactly one event");
  assert.equal(captured[0][0], "[saga:performance] file-upload-url");
  const payload = JSON.parse(captured[0][1]);
  assert.equal(payload.statusCode, 500);
  assert.equal(payload.outcome, "error");
  assert.doesNotMatch(JSON.stringify(payload), /RAW_PROVIDER_DETAILS|Error:|stack|message/i);
});


test("five private R2 read routes emit one allowlisted completion event with aggregated stage timings", async () => {
  const events = [
    ["activity-material-download", "saga.activity_material_download", "TEACHER", 206],
    ["lms-lesson-attachment-download", "saga.lms_lesson_attachment_download", "STUDENT", 302],
    ["lms-quiz-response-download", "saga.lms_quiz_response_download", "TEACHER", 302],
    ["class-chat-attachment-download", "saga.class_chat_attachment_download", "STUDENT", 302],
    ["content-image-retrieval", "saga.content_image_retrieval", "STUDENT", 200]
  ];
  const originalInfo = console.info;
  const captured = [];
  console.info = (...args) => captured.push(args);
  try {
    for (const [event, , role, status] of events) {
      const response = await withPortalFileDeliveryTelemetry(event, async telemetry => {
        await telemetry.measureStage("session", () => telemetry.setRole(role));
        await telemetry.measureStage("lookup", () => true);
        await telemetry.measureStage("lookup", () => true);
        await telemetry.measureStage("provider", () => true);
        return new Response(null, { status });
      });
      assert.equal(response.status, status);
    }
  } finally {
    console.info = originalInfo;
  }

  assert.equal(captured.length, events.length, "every read request must emit exactly one completion event");
  for (const [index, [, expectedEvent, expectedRole, expectedStatus]] of events.entries()) {
    assert.equal(captured[index][0], "[saga:performance] file-delivery");
    const payload = JSON.parse(captured[index][1]);
    assert.deepEqual(Object.keys(payload).sort(), [
      "durationMs", "event", "lookupMs", "providerMs", "requestId",
      "role", "sessionMs", "outcome", "statusCode"
    ].sort());
    assert.equal(payload.event, expectedEvent);
    assert.match(payload.requestId, /^[0-9a-f-]{36}$/i);
    assert.equal(payload.role, expectedRole);
    assert.equal(payload.statusCode, expectedStatus);
    assert.equal(payload.outcome, "success");
    for (const key of ["durationMs", "sessionMs", "lookupMs", "providerMs"]) {
      assert.equal(typeof payload[key], "number");
      assert.ok(Number.isFinite(payload[key]) && payload[key] >= 0);
    }
    assert.doesNotMatch(JSON.stringify(payload), /studentId|teacherId|schoolId|classId|subjectId|quizId|attemptId|messageId|attachmentId|fileKey|filename|signedUrl|email|token|providerResponse/i);
  }
});

test("file-delivery stage timings accumulate repeated lookup/provider work", () => {
  const originalInfo = console.info;
  const captured = [];
  console.info = (...args) => captured.push(args);
  try {
    const telemetry = createPortalFileDeliveryTelemetry("content-image-retrieval");
    const simulatedStart = performance.now() - 10;
    telemetry.recordStage("lookup", simulatedStart);
    telemetry.recordStage("lookup", simulatedStart);
    telemetry.recordStage("provider", simulatedStart);
    telemetry.recordStage("provider", simulatedStart);
    telemetry.finish();
  } finally {
    console.info = originalInfo;
  }

  const payload = JSON.parse(captured[0][1]);
  assert.ok(payload.lookupMs >= 19, "repeated lookup durations should accumulate");
  assert.ok(payload.providerMs >= 19, "repeated provider durations should accumulate");
});

test("all five private R2 read routes use file-delivery telemetry and retain their access/response boundaries", () => {
  const routes = [
    ["../src/app/api/activities/materials/download/route.ts", "activity-material-download"],
    ["../src/app/api/lms/lesson-attachments/[id]/download/route.ts", "lms-lesson-attachment-download"],
    ["../src/app/api/lms/quiz-responses/download/route.ts", "lms-quiz-response-download"],
    ["../src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts", "class-chat-attachment-download"],
    ["../src/app/api/content-images/[id]/route.ts", "content-image-retrieval"]
  ];

  for (const [path, event] of routes) {
    const source = read(path);
    assert.match(source, new RegExp('withPortalFileDeliveryTelemetry\\("' + event + '"'));
    assert.match(source, /telemetry\.measureStage\("session"/);
    assert.match(source, /telemetry\.measureStage\("lookup"/);
    assert.match(source, /telemetry\.measureStage\("provider"/);
    assert.doesNotMatch(source, /console\.(?:log|info|warn|error)\s*\(/);
  }

  const materials = read("../src/app/api/activities/materials/download/route.ts");
  assert.match(materials, /isPublicationDue/);
  assert.match(materials, /availableAt/);
  assert.match(materials, /Accept-Ranges/);
  assert.match(materials, /request\.headers\.get\("range"\)/);

  const lesson = read("../src/app/api/lms/lesson-attachments/[id]/download/route.ts");
  assert.match(lesson, /activityEnrollmentIdentity/);
  assert.match(lesson, /prerequisiteId/);
  assert.match(lesson, /isPreview/);
  assert.match(lesson, /Accept-Ranges/);

  const quiz = read("../src/app/api/lms/quiz-responses/download/route.ts");
  assert.match(quiz, /expectedPrefix/);
  assert.match(quiz, /\.fileKey === fileKey/);

  const chat = read("../src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");
  assert.match(chat, /checkAuthThrottle/);
  assert.match(chat, /class-chat-messages/);
  assert.match(chat, /messageId/);

  const contentImages = read("../src/app/api/content-images/[id]/route.ts");
  assert.match(contentImages, /HeadObjectCommand/);
  assert.match(contentImages, /GetObjectCommand/);
  assert.match(contentImages, /ContentLength > 5 \* 1024 \* 1024/);
  assert.match(contentImages, /contentImageObjectKey/);
});

test("unexpected file-delivery exceptions finalize a sanitized event before rethrowing", async () => {
  const originalInfo = console.info;
  const captured = [];
  console.info = (...args) => captured.push(args);
  try {
    await assert.rejects(
      withPortalFileDeliveryTelemetry("activity-material-download", async () => {
        throw new Error("RAW_R2_READ_EXCEPTION_must_not_be_logged");
      }),
      /RAW_R2_READ_EXCEPTION_must_not_be_logged/
    );
  } finally {
    console.info = originalInfo;
  }

  assert.equal(captured.length, 1, "unexpected exceptions must emit exactly one completion event");
  assert.equal(captured[0][0], "[saga:performance] file-delivery");
  const payload = JSON.parse(captured[0][1]);
  assert.equal(payload.event, "saga.activity_material_download");
  assert.equal(payload.statusCode, 500);
  assert.equal(payload.outcome, "error");
  assert.doesNotMatch(JSON.stringify(payload), /RAW_R2_READ_EXCEPTION|Error:|stack|message/i);
});
