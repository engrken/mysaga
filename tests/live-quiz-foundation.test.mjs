import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  getLiveQuizMaxParticipants,
  isLiveQuizRuntimeEnabled,
  isLiveQuizTeaserEnabled
} from "../src/lib/live-quiz/feature-flags.ts";
import {
  canTransitionLiveQuizSession,
  classifyLiveQuizAnswerReceipt,
  resolveLiveQuizAnswerTimeline
} from "../src/lib/live-quiz/session-state.ts";
import {
  digestLiveQuizJoinCode,
  generateLiveQuizJoinCode,
  isValidLiveQuizJoinCode,
  verifyLiveQuizJoinCode
} from "../src/lib/live-quiz/join-code.ts";
import { calculateLiveQuizGameScore } from "../src/lib/live-quiz/scoring.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Live Quiz defaults to disabled when switches are unset and teaser/runtime switches are independent", () => {
  const previousTeaser = process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER;
  const previousRuntime = process.env.SAGA_LIVE_QUIZ_ENABLED;

  try {
    delete process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER;
    delete process.env.SAGA_LIVE_QUIZ_ENABLED;

    assert.equal(isLiveQuizTeaserEnabled(), false);
    assert.equal(isLiveQuizRuntimeEnabled(), false);

    process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER = "true";
    process.env.SAGA_LIVE_QUIZ_ENABLED = "false";

    assert.equal(isLiveQuizTeaserEnabled(), true);
    assert.equal(isLiveQuizRuntimeEnabled(), false);
    assert.equal(isLiveQuizTeaserEnabled("TRUE"), false);
    assert.equal(isLiveQuizRuntimeEnabled("true"), true);
  } finally {
    if (previousTeaser === undefined) {
      delete process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER;
    } else {
      process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER = previousTeaser;
    }

    if (previousRuntime === undefined) {
      delete process.env.SAGA_LIVE_QUIZ_ENABLED;
    } else {
      process.env.SAGA_LIVE_QUIZ_ENABLED = previousRuntime;
    }
  }
});

test("per-session participant ceiling is bounded and has a safe default", () => {
  assert.equal(getLiveQuizMaxParticipants(""), 50);
  assert.equal(getLiveQuizMaxParticipants("not-a-number"), 50);
  assert.equal(getLiveQuizMaxParticipants("1"), 50);
  assert.equal(getLiveQuizMaxParticipants("18"), 18);
  assert.equal(getLiveQuizMaxParticipants("50"), 50);
  assert.equal(getLiveQuizMaxParticipants("100"), 100);
  assert.equal(getLiveQuizMaxParticipants("101"), 100);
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
  assert.match(teaser, /Available/);
  assert.match(teaser, /Only students enrolled in your class and school can join/);
  assert.doesNotMatch(teaser, /onClick=|<button|<form/);
  assert.match(teacherWorkspace, /<LiveQuizTeaser audience="teacher"\s*\/>/);
  assert.match(studentWorkspace, /<LiveQuizTeaser audience="student"\s*\/>/);
});

test("Prisma schema and migration define separate session, participant, answer, and event records", () => {
  const schema = read("../prisma/schema.prisma");
  const migration = read("../prisma/migrations/20261220000100_live_quiz_foundation/migration.sql");

  for (const model of ["LmsLiveQuizSession", "LmsLiveQuizParticipant", "LmsLiveQuizAnswer", "LmsLiveQuizEvent", "LmsLiveQuizFeedback"]) {
    assert.match(schema, new RegExp("model " + model + " \\{"));
    assert.match(migration, new RegExp('CREATE TABLE "' + model + '"'));
  }
  assert.match(schema, /joinCodeHash\s+String\s+@unique/);
  assert.match(schema, /@@unique\(\[participantId, questionKey\]\)/);
  assert.match(schema, /schoolId\s+String[\s\S]*?session\s+LmsLiveQuizSession[\s\S]*?fields:\s*\[schoolId, sessionId\][\s\S]*?student\s+User[\s\S]*?fields:\s*\[schoolId, studentId\]/);
  assert.match(schema, /LmsLiveQuizAnswer\s*\{[\s\S]*?fields:\s*\[sessionId, participantId\], references:\s*\[sessionId, id\]/);
  assert.match(schema, /@@unique\(\[sessionId, id\], map: "LmsLiveQuizParticipant_sessionId_id_key"\)/);
  assert.match(migration, /"LmsLiveQuizAnswer_participantId_questionKey_key"/);
  assert.match(schema, /questionSnapshot\s+Json/);
  assert.match(schema, /eventSequence\s+Int/);
  assert.match(schema, /@@unique\(\[sessionId, userId\]\)/);
  assert.match(migration, /LmsLiveQuizFeedback_sessionId_userId_key/);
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


test("Live Quiz PINs are uniformly formatted and stored as keyed digests", () => {
  const signingKey = Buffer.alloc(32, 0x5a).toString("hex");
  for (let index = 0; index < 100; index += 1) {
    const code = generateLiveQuizJoinCode();
    assert.match(code, /^\d{6}$/);
    assert.equal(isValidLiveQuizJoinCode(code), true);
  }

  const digest = digestLiveQuizJoinCode("004219", signingKey);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(verifyLiveQuizJoinCode("004219", digest, signingKey), true);
  assert.equal(verifyLiveQuizJoinCode("004218", digest, signingKey), false);
  assert.equal(verifyLiveQuizJoinCode("004219", digest, signingKey + "-different"), false);
  assert.equal(verifyLiveQuizJoinCode("42", digest, signingKey), false);
  assert.equal(verifyLiveQuizJoinCode("004219", "not-a-digest", signingKey), false);
});

test("Live Quiz PIN digest requires a high-entropy server secret and six-digit code", () => {
  assert.throws(() => digestLiveQuizJoinCode("123456", "short"));
  assert.throws(() => digestLiveQuizJoinCode("12345", Buffer.alloc(32, 0x5a).toString("hex")));
  assert.equal(isValidLiveQuizJoinCode(123456), false);
  assert.equal(isValidLiveQuizJoinCode("12 456"), false);
});

test("Live Quiz game scoring separates correctness points from optional speed bonus", () => {
  const score = calculateLiveQuizGameScore({
    isCorrect: true,
    basePoints: 100,
    answerStatus: "ACCEPTED",
    serverReceivedAt: "2026-12-06T10:00:20.000Z",
    questionOpenedAt: "2026-12-06T10:00:00.000Z",
    questionDeadlineAt: "2026-12-06T10:01:00.000Z",
    speedBonusEnabled: true,
    maxSpeedBonusPoints: 50
  });
  assert.deepEqual(score, { gamePoints: 133, speedBonusPoints: 33 });
});

test("grace-period answers receive correctness points but never speed bonus", () => {
  const score = calculateLiveQuizGameScore({
    isCorrect: true,
    basePoints: 100,
    answerStatus: "ACCEPTED_GRACE",
    serverReceivedAt: "2026-12-06T10:01:05.000Z",
    questionOpenedAt: "2026-12-06T10:00:00.000Z",
    questionDeadlineAt: "2026-12-06T10:01:00.000Z",
    speedBonusEnabled: true,
    maxSpeedBonusPoints: 50
  });
  assert.deepEqual(score, { gamePoints: 100, speedBonusPoints: 0 });
});

test("incorrect and late-rejected answers cannot earn live game or speed points", () => {
  const base = {
    basePoints: 100,
    answerStatus: "ACCEPTED",
    serverReceivedAt: "2026-12-06T10:00:20.000Z",
    questionOpenedAt: "2026-12-06T10:00:00.000Z",
    questionDeadlineAt: "2026-12-06T10:01:00.000Z",
    speedBonusEnabled: true,
    maxSpeedBonusPoints: 50
  };
  assert.deepEqual(calculateLiveQuizGameScore({ ...base, isCorrect: false }), {
    gamePoints: 0, speedBonusPoints: 0
  });
  assert.deepEqual(calculateLiveQuizGameScore({
    ...base, isCorrect: true, answerStatus: "LATE_REJECTED"
  }), { gamePoints: 0, speedBonusPoints: 0 });
});

test("speed bonus is zero for invalid timing and disabled speed mode", () => {
  const base = {
    isCorrect: true,
    basePoints: 80,
    answerStatus: "ACCEPTED",
    serverReceivedAt: "not-a-date",
    questionOpenedAt: "2026-12-06T10:00:00.000Z",
    questionDeadlineAt: "2026-12-06T10:01:00.000Z",
    speedBonusEnabled: true,
    maxSpeedBonusPoints: 50
  };
  assert.deepEqual(calculateLiveQuizGameScore(base), { gamePoints: 80, speedBonusPoints: 0 });
  assert.deepEqual(calculateLiveQuizGameScore({
    ...base,
    serverReceivedAt: "2026-12-06T10:00:10.000Z",
    speedBonusEnabled: false
  }), { gamePoints: 80, speedBonusPoints: 0 });
});

test("Live Quiz game scoring rejects unsafe point settings", () => {
  const valid = {
    isCorrect: true,
    basePoints: 80,
    answerStatus: "ACCEPTED",
    serverReceivedAt: "2026-12-06T10:00:10.000Z",
    questionOpenedAt: "2026-12-06T10:00:00.000Z",
    questionDeadlineAt: "2026-12-06T10:01:00.000Z",
    speedBonusEnabled: true,
    maxSpeedBonusPoints: 50
  };
  assert.throws(() => calculateLiveQuizGameScore({ ...valid, basePoints: -1 }));
  assert.throws(() => calculateLiveQuizGameScore({ ...valid, maxSpeedBonusPoints: 1001 }));
});


test("Live Quiz HMAC key is documented as server-only and is not exposed as a public variable", () => {
  const env = read("../.env.example");
  assert.match(env, /^SAGA_LIVE_QUIZ_JOIN_CODE_SECRET=/m);
  assert.doesNotMatch(env, /NEXT_PUBLIC_SAGA_LIVE_QUIZ_JOIN_CODE_SECRET/);
});


test("answer captured before a host advance remains eligible even if the host-close event commits first", () => {
  const events = [
    {
      eventType: "QUESTION_OPENED",
      sequence: 2,
      payload: {
        questionKey: "q-1",
        openedAt: "2026-12-06T10:00:00.000Z",
        deadlineAt: "2026-12-06T10:00:20.000Z"
      }
    },
    {
      eventType: "QUESTION_CLOSED",
      sequence: 5,
      payload: {
        questionKey: "q-1",
        closedAt: "2026-12-06T10:00:21.000Z",
        reason: "HOST_ADVANCE"
      }
    }
  ];

  const timely = resolveLiveQuizAnswerTimeline({
    questionKey: "q-1",
    serverReceivedAt: "2026-12-06T10:00:20.500Z",
    events
  });
  assert.equal(timely.isOpenAtReceipt, true);
  assert.equal(timely.deadlineAt?.toISOString(), "2026-12-06T10:00:20.000Z");
  assert.equal(timely.closedAt, null);
  assert.equal(classifyLiveQuizAnswerReceipt({
    sessionStatus: "IN_PROGRESS",
    serverReceivedAt: "2026-12-06T10:00:20.500Z",
    deadlineAt: timely.deadlineAt,
    gracePeriodSeconds: 15
  }), "ACCEPTED_GRACE");

  const afterClose = resolveLiveQuizAnswerTimeline({
    questionKey: "q-1",
    serverReceivedAt: "2026-12-06T10:00:21.001Z",
    events
  });
  assert.equal(afterClose.isOpenAtReceipt, false);
  assert.equal(afterClose.closedAt?.toISOString(), "2026-12-06T10:00:21.000Z");
});

test("answer timing excludes paused time when calculating active duration after resume", () => {
  const events = [
    {
      eventType: "QUESTION_OPENED",
      sequence: 2,
      payload: {
        questionKey: "q-2",
        openedAt: "2026-12-06T10:00:00.000Z",
        deadlineAt: "2026-12-06T10:00:20.000Z"
      }
    },
    {
      eventType: "SESSION_PAUSED",
      sequence: 3,
      payload: {
        questionKey: "q-2",
        pausedAt: "2026-12-06T10:00:10.000Z"
      }
    },
    {
      eventType: "SESSION_RESUMED",
      sequence: 4,
      payload: {
        questionKey: "q-2",
        resumedAt: "2026-12-06T10:00:15.000Z",
        deadlineAt: "2026-12-06T10:00:25.000Z"
      }
    }
  ];

  const timeline = resolveLiveQuizAnswerTimeline({
    questionKey: "q-2",
    serverReceivedAt: "2026-12-06T10:00:16.000Z",
    events
  });
  assert.equal(timeline.isOpenAtReceipt, true);
  assert.equal(timeline.deadlineAt?.toISOString(), "2026-12-06T10:00:25.000Z");
  assert.equal(timeline.activeElapsedMs, 11_000);
});


test("answers received before early completion or cancellation remain eligible despite transaction ordering", () => {
  const openedAt = "2026-12-06T10:00:00.000Z";
  const deadlineAt = "2026-12-06T10:00:30.000Z";
  const completedEvents = [
    { eventType: "QUESTION_OPENED", sequence: 1, payload: { questionKey: "q-close", openedAt, deadlineAt } },
    { eventType: "SESSION_COMPLETED", sequence: 2, payload: { questionKey: "q-close", completedAt: "2026-12-06T10:00:12.000Z" } }
  ];
  const beforeComplete = resolveLiveQuizAnswerTimeline({
    questionKey: "q-close",
    serverReceivedAt: "2026-12-06T10:00:11.000Z",
    events: completedEvents
  });
  assert.equal(beforeComplete.isOpenAtReceipt, true);
  const afterComplete = resolveLiveQuizAnswerTimeline({
    questionKey: "q-close",
    serverReceivedAt: "2026-12-06T10:00:13.000Z",
    events: completedEvents
  });
  assert.equal(afterComplete.isOpenAtReceipt, false);
  assert.equal(afterComplete.closedAt?.toISOString(), "2026-12-06T10:00:12.000Z");

  const cancelledEvents = [
    { eventType: "QUESTION_OPENED", sequence: 1, payload: { questionKey: "q-cancel", openedAt, deadlineAt } },
    { eventType: "SESSION_CANCELLED", sequence: 2, payload: { questionKey: "q-cancel", cancelledAt: "2026-12-06T10:00:14.000Z" } }
  ];
  const beforeCancel = resolveLiveQuizAnswerTimeline({
    questionKey: "q-cancel",
    serverReceivedAt: "2026-12-06T10:00:13.000Z",
    events: cancelledEvents
  });
  assert.equal(beforeCancel.isOpenAtReceipt, true);
  const afterCancel = resolveLiveQuizAnswerTimeline({
    questionKey: "q-cancel",
    serverReceivedAt: "2026-12-06T10:00:15.000Z",
    events: cancelledEvents
  });
  assert.equal(afterCancel.isOpenAtReceipt, false);
  assert.equal(afterCancel.closedAt?.toISOString(), "2026-12-06T10:00:14.000Z");
});
