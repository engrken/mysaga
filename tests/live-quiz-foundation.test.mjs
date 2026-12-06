import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  isLiveQuizRuntimeEnabled,
  isLiveQuizTeaserEnabled
} from "../src/lib/live-quiz/feature-flags.ts";
import {
  canTransitionLiveQuizSession,
  classifyLiveQuizAnswerReceipt
} from "../src/lib/live-quiz/session-state.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Live Quiz is disabled by default and teaser/runtime switches are independent", () => {
  assert.equal(isLiveQuizTeaserEnabled(undefined), false);
  assert.equal(isLiveQuizRuntimeEnabled(undefined), false);
  assert.equal(isLiveQuizTeaserEnabled("true"), true);
  assert.equal(isLiveQuizRuntimeEnabled("false"), false);
  assert.equal(isLiveQuizTeaserEnabled("TRUE"), false);
});

test("session state machine allows only explicitly supported transitions", () => {
  assert.equal(canTransitionLiveQuizSession("WAITING", "IN_PROGRESS"), true);
  assert.equal(canTransitionLiveQuizSession("WAITING", "CANCELLED"), true);
  assert.equal(canTransitionLiveQuizSession("IN_PROGRESS", "PAUSED"), true);
  assert.equal(canTransitionLiveQuizSession("PAUSED", "IN_PROGRESS"), true);
  assert.equal(canTransitionLiveQuizSession("COMPLETED", "IN_PROGRESS"), false);
  assert.equal(canTransitionLiveQuizSession("CANCELLED", "WAITING"), false);
});

test("server receipt time controls normal, grace-period, and late answer classification", () => {
  const deadlineAt = "2026-12-06T10:00:00.000Z";
  const classify = serverReceivedAt => classifyLiveQuizAnswerReceipt({
    sessionStatus: "IN_PROGRESS",
    serverReceivedAt,
    deadlineAt,
    gracePeriodSeconds: 15
  });

  assert.equal(classify("2026-12-06T09:59:59.000Z"), "ACCEPTED");
  assert.equal(classify("2026-12-06T10:00:00.000Z"), "ACCEPTED");
  assert.equal(classify("2026-12-06T10:00:15.000Z"), "ACCEPTED_GRACE");
  assert.equal(classify("2026-12-06T10:00:15.001Z"), "LATE_REJECTED");
  assert.equal(classifyLiveQuizAnswerReceipt({
    sessionStatus: "WAITING",
    serverReceivedAt: "2026-12-06T09:59:00.000Z",
    deadlineAt,
    gracePeriodSeconds: 15
  }), "SESSION_NOT_ACTIVE");
});

test("grace-period input is bounded and malformed server times are rejected", () => {
  assert.equal(classifyLiveQuizAnswerReceipt({
    sessionStatus: "IN_PROGRESS",
    serverReceivedAt: "2026-12-06T10:00:30.000Z",
    deadlineAt: "2026-12-06T10:00:00.000Z",
    gracePeriodSeconds: 999
  }), "ACCEPTED_GRACE");
  assert.equal(classifyLiveQuizAnswerReceipt({
    sessionStatus: "IN_PROGRESS",
    serverReceivedAt: "not-a-date",
    deadlineAt: null,
    gracePeriodSeconds: 15
  }), "SESSION_NOT_ACTIVE");
});

test("teaser is role-aware, feature-flagged, and has no interactive live-session action", () => {
  const teaser = read("../src/components/lms/LiveQuizTeaser.tsx");
  const teacherWorkspace = read("../src/components/ClassActivities.tsx");
  const studentWorkspace = read("../src/components/lms/LmsStudentActivities.tsx");

  assert.match(teaser, /isLiveQuizTeaserEnabled/);
  assert.match(teaser, /audience: "teacher" \| "student"/);
  assert.match(teaser, /Coming soon/);
  assert.doesNotMatch(teaser, /onClick=|<button|<form/);
  assert.match(teacherWorkspace, /<LiveQuizTeaser audience="teacher"\s*\/>/);
  assert.match(studentWorkspace, /<LiveQuizTeaser audience="student"\s*\/>/);
});

test("Prisma schema and migration define separate session, participant, answer, and event records", () => {
  const schema = read("../prisma/schema.prisma");
  const migration = read("../prisma/migrations/20261206000100_live_quiz_foundation/migration.sql");

  for (const model of ["LmsLiveQuizSession", "LmsLiveQuizParticipant", "LmsLiveQuizAnswer", "LmsLiveQuizEvent"]) {
    assert.match(schema, new RegExp("model " + model + " \\{"));
    assert.match(migration, new RegExp('CREATE TABLE "' + model + '"'));
  }
  assert.match(schema, /joinCodeHash\s+String\s+@unique/);
  assert.match(schema, /@@unique\(\[participantId, questionKey\]\)/);
  assert.match(migration, /"LmsLiveQuizAnswer_participantId_questionKey_key"/);
  assert.match(schema, /questionSnapshot\s+Json/);
  assert.match(schema, /eventSequence\s+Int/);
});

test("offline answer outbox uses IndexedDB and exposes explicit acknowledgement cleanup", () => {
  const queue = read("../src/lib/live-quiz/offline-answer-queue.ts");
  assert.match(queue, /indexedDB\.open/);
  assert.match(queue, /queueLiveQuizAnswer/);
  assert.match(queue, /getPendingLiveQuizAnswers/);
  assert.match(queue, /acknowledgeLiveQuizAnswer/);
  assert.match(queue, /clearPendingLiveQuizAnswers/);
  assert.doesNotMatch(queue, /localStorage/);
});
