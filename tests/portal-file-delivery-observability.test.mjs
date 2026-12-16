import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPortalFileDeliveryTelemetry } from "../src/lib/portal-performance.ts";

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
