import test from "node:test";
import assert from "node:assert/strict";
import { buildCognixErrorEvent, canReportCognixEvent, COGNIX_REPORT_COOLDOWN_MS } from "../src/lib/cognix-error-event.ts";

test("builds a fixed technical event without application or user data", () => {
  const event = buildCognixErrorEvent("saga", "2026-11-30T12:00:00.000Z", "6ba7b810-9dad-11d1-80b4-00c04fd430c8");
  assert.deepEqual(event, {
    schemaVersion: 1,
    eventId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
    occurredAt: "2026-11-30T12:00:00.000Z",
    app: "saga",
    category: "database_unavailable",
    severity: "critical",
    component: "database",
    operationCode: "read",
    httpStatus: 503,
    dependencyCode: "primary_database",
    environment: process.env.VERCEL_ENV === "production" ? "production" : "staging",
  });
  for (const key of ["message", "stack", "requestBody", "userId", "schoolId", "studentId", "databaseUrl"]) {
    assert.equal(Object.hasOwn(event, key), false, `Unexpected field: ${key}`);
  }
});

test("suppresses repeated reports inside a warm-instance cooldown window", () => {
  const first = 1_000_000;
  assert.equal(canReportCognixEvent(undefined, first), true);
  assert.equal(canReportCognixEvent(first, first + COGNIX_REPORT_COOLDOWN_MS - 1), false);
  assert.equal(canReportCognixEvent(first, first + COGNIX_REPORT_COOLDOWN_MS), true);
  assert.equal(canReportCognixEvent(first, first - 1), false);
});
