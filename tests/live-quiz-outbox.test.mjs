import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createLiveQuizOutboxDispatcher, createCoalescedLiveQuizOutboxDrain } from "../src/lib/live-quiz/outbox-dispatcher.ts";
import { isAuthorizedLiveQuizOutboxRequest } from "../src/lib/live-quiz/outbox-cron-auth.ts";
import { createStaleLiveQuizSessionExpirer } from "../src/lib/live-quiz/session-maintenance-core.ts";

test("outbox dispatcher marks a wake-up published only after provider success", async () => {
  const items = [{
    id: "outbox_1",
    sessionId: "session_1",
    schoolId: "school_1",
    sequence: 12,
    attemptCount: 1,
    claimToken: "claim_1"
  }];
  const published = [];
  const marked = [];
  const retries = [];
  const dispatcher = createLiveQuizOutboxDispatcher({
    now: () => new Date("2026-12-06T12:00:00.000Z"),
    store: {
      claimDue: async input => {
        assert.equal(input.limit, 10);
        assert.equal(input.claimToken.length > 10, true);
        return items;
      },
      markPublished: async (item, at) => {
        marked.push({ item, at });
        return true;
      },
      scheduleRetry: async (item, at, code) => {
        retries.push({ item, at, code });
        return true;
      }
    },
    publish: async (...args) => {
      published.push(args);
      return true;
    }
  });

  assert.deepEqual(await dispatcher.dispatchBatch(), {
    claimed: 1, published: 1, retried: 0, deadLettered: 0, lostClaims: 0
  });
  assert.deepEqual(published, [["school_1", "session_1", 12]]);
  assert.equal(marked.length, 1);
  assert.equal(marked[0].item.id, "outbox_1");
  assert.equal(retries.length, 0);
});

test("provider failure releases the claim with exponential retry and a safe error code", async () => {
  const retries = [];
  const item = {
    id: "outbox_2",
    sessionId: "session_2",
    schoolId: "school_1",
    sequence: 7,
    attemptCount: 3,
    claimToken: "claim_2"
  };
  const dispatcher = createLiveQuizOutboxDispatcher({
    now: () => new Date("2026-12-06T12:00:00.000Z"),
    store: {
      claimDue: async () => [item],
      markPublished: async () => true,
      scheduleRetry: async (claimed, availableAt, errorCode) => {
        retries.push({ claimed, availableAt, errorCode });
        return true;
      }
    },
    publish: async () => false
  });

  assert.deepEqual(await dispatcher.dispatchBatch(100), {
    claimed: 1, published: 0, retried: 1, deadLettered: 0, lostClaims: 0
  });
  assert.equal(retries.length, 1);
  assert.equal(retries[0].availableAt.toISOString(), "2026-12-06T12:00:04.000Z");
  assert.equal(retries[0].errorCode, "PROVIDER_UNAVAILABLE");
});

test("concurrent dispatchers rely on atomic store claims and cannot publish the same lease twice", async () => {
  let claimed = false;
  const item = {
    id: "outbox_3",
    sessionId: "session_3",
    schoolId: "school_2",
    sequence: 19,
    attemptCount: 1,
    claimToken: "claim_3"
  };
  let publishCount = 0;
  const store = {
    claimDue: async () => {
      if (claimed) return [];
      claimed = true;
      return [item];
    },
    markPublished: async () => true,
    scheduleRetry: async () => true
  };
  const createDispatcher = () => createLiveQuizOutboxDispatcher({
    store,
    publish: async () => {
      publishCount += 1;
      return true;
    }
  });
  const [first, second] = await Promise.all([
    createDispatcher().dispatchBatch(1),
    createDispatcher().dispatchBatch(1)
  ]);
  assert.equal(first.claimed + second.claimed, 1);
  assert.equal(publishCount, 1);
});

test("overlapping in-process outbox drains share one bounded batch", async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const coalesced = createCoalescedLiveQuizOutboxDrain(async limit => {
    calls += 1;
    assert.equal(limit, 10);
    await gate;
    return { published: 3 };
  });
  const first = coalesced(10);
  const second = coalesced(10);
  assert.equal(calls, 1);
  release();
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.deepEqual(firstResult, { published: 3 });
  assert.deepEqual(secondResult, { published: 3 });
  const next = await coalesced(10);
  assert.deepEqual(next, { published: 3 });
  assert.equal(calls, 2, "A completed drain must release the coalescer for the next batch.");
});

test("lost claim does not report a row as delivered", async () => {
  const item = {
    id: "outbox_4",
    sessionId: "session_4",
    schoolId: "school_2",
    sequence: 20,
    attemptCount: 1,
    claimToken: "claim_4"
  };
  const dispatcher = createLiveQuizOutboxDispatcher({
    store: {
      claimDue: async () => [item],
      markPublished: async () => false,
      scheduleRetry: async () => false
    },
    publish: async () => true
  });
  assert.deepEqual(await dispatcher.dispatchBatch(1), {
    claimed: 1, published: 0, retried: 0, deadLettered: 0, lostClaims: 1
  });
});

test("a repeatedly failing provider message is dead-lettered after twelve attempts", async () => {
  const schedules = [];
  const item = { id: "outbox_dead", sessionId: "session_dead", schoolId: "school_9", sequence: 32, attemptCount: 12, claimToken: "claim_dead" };
  const now = () => new Date("2026-12-06T13:00:00.000Z");
  const dispatcher = createLiveQuizOutboxDispatcher({
    now,
    store: {
      claimDue: async () => [item],
      markPublished: async () => true,
      scheduleRetry: async (claimed, availableAt, code, deadAt) => { schedules.push({ claimed, availableAt, code, deadAt }); return true; }
    },
    publish: async () => false
  });
  assert.deepEqual(await dispatcher.dispatchBatch(), { claimed: 1, published: 0, retried: 0, deadLettered: 1, lostClaims: 0 });
  assert.equal(schedules[0].code, "MAX_ATTEMPTS_REACHED");
  assert.equal(schedules[0].deadAt.toISOString(), now().toISOString());
});


test("routine outbox drains skip retention and dead-letter maintenance queries", () => {
  const source = readFileSync(new URL("../src/lib/live-quiz/outbox.ts", import.meta.url), "utf8");
  const cron = readFileSync(new URL("../src/app/api/cron/live-quiz-outbox/route.ts", import.meta.url), "utf8");
  const runnerStart = source.indexOf("async function runPendingLiveQuizOutbox");
  const coalescerStart = source.indexOf("const coalescedOutboxDrain", runnerStart);
  const maintenanceStart = source.indexOf("export async function maintainAndDispatchPendingLiveQuizOutbox");
  assert.ok(runnerStart >= 0 && coalescerStart > runnerStart && maintenanceStart > coalescerStart);
  const hotPath = source.slice(runnerStart, coalescerStart);
  const maintenance = source.slice(maintenanceStart);
  assert.doesNotMatch(hotPath, /LIVE_QUIZ_OUTBOX_CLEANUP_SQL|LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL/);
  assert.match(maintenance, /LIVE_QUIZ_OUTBOX_CLEANUP_SQL/);
  assert.match(maintenance, /LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL/);
  assert.match(cron, /maintainAndDispatchPendingLiveQuizOutbox\(25\)/);
});

test("cron authorization rejects missing, wrong, malformed, and non-bearer credentials", () => {
  const secret = "a-very-long-test-cron-secret-with-more-than-thirty-two-characters";
  const request = authorization => new Request("https://example.test/api/cron/live-quiz-outbox", {
    headers: authorization ? { authorization } : {}
  });

  assert.equal(isAuthorizedLiveQuizOutboxRequest(request(undefined), secret), false);
  assert.equal(isAuthorizedLiveQuizOutboxRequest(request(""), secret), false);
  assert.equal(isAuthorizedLiveQuizOutboxRequest(request("Basic " + secret), secret), false);
  assert.equal(isAuthorizedLiveQuizOutboxRequest(request("Bearer wrong-secret"), secret), false);
  assert.equal(isAuthorizedLiveQuizOutboxRequest(request("Bearer " + secret + "x"), secret), false);
  assert.equal(isAuthorizedLiveQuizOutboxRequest(request("Bearer " + secret), ""), false);
});

test("cron authorization accepts only the configured bearer secret", () => {
  const secret = "cron-secret-that-is-never-sent-to-the-browser-or-query-string";
  const request = new Request("https://example.test/api/cron/live-quiz-outbox", {
    headers: { authorization: "Bearer " + secret }
  });
  assert.equal(isAuthorizedLiveQuizOutboxRequest(request, secret), true);
});


test("Vercel Hobby schedule invokes the protected outbox maintenance endpoint every 15 minutes", () => {
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const schedule = config.schedules?.["live-quiz-outbox-maintenance"];
  assert.deepEqual(schedule, {
    path: "/api/cron/live-quiz-outbox",
    schedule: "*/15 * * * *",
    requestMethod: "GET"
  });
  assert.equal(
    (config.crons ?? []).some(item => item.path === "/api/cron/live-quiz-outbox"),
    false,
    "Do not register the outbox endpoint twice through both Cron Jobs and Schedules."
  );
});


test("school operations route is school-admin-only, school-scoped and does not requeue without a configured provider", () => {
  const route = readFileSync(new URL("../src/app/api/lms/live-quiz/operations/outbox/route.ts", import.meta.url), "utf8");
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(route, /requireSchoolAdmin\(teacher\.schoolId\)/);
  assert.match(route, /liveSession\."schoolId" = \$\{access\.operator\.schoolId\}/);
  assert.match(route, /DEAD_LETTER_LIMIT = 20/);
  assert.match(route, /LOOKBACK_DAYS = 30/);
  assert.ok(route.includes('AND outbox."availableAt" <= ${observedAt}'), "Scheduled backoff must not be reported as a stale due queue.");
  assert.match(route, /FOR UPDATE OF outbox/);
  assert.match(route, /outbox\."deadAt" IS NOT NULL/);
  assert.match(route, /outbox\."publishedAt" IS NULL/);
  assert.match(route, /LIVE_QUIZ_OUTBOX_REQUEUED/);
  assert.doesNotMatch(route, /dispatchPendingLiveQuizOutbox\(/,
    "A school-scoped requeue must not drain an unrelated school global outbox item.");
  assert.match(route, /!isLiveQuizRuntimeEnabled\(\) \|\| !isUpstashLiveQuizTransportConfigured\(\)/);
  assert.doesNotMatch(route, /joinCodeHash|answerJson|studentId|emailAddress/);
});


test("the runtime kill switch suppresses scheduled provider dispatch but keeps bounded retention maintenance", () => {
  const source = readFileSync(new URL("../src/lib/live-quiz/outbox.ts", import.meta.url), "utf8");
  const start = source.indexOf("export async function maintainAndDispatchPendingLiveQuizOutbox");
  const maintenance = source.slice(start);
  assert.match(maintenance, /const runtimeEnabled = isLiveQuizRuntimeEnabled\(\)/);
  assert.match(maintenance, /runtimeEnabled\s*\?\s*await dispatchPendingLiveQuizOutbox\(limit\)/);
  assert.match(maintenance, /LIVE_QUIZ_OUTBOX_CLEANUP_SQL/);
  assert.match(maintenance, /LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL/);
  assert.match(maintenance, /providerConfigured: isUpstashLiveQuizTransportConfigured\(\)/);
});


test("Live Quiz operations health escalates dead letters, expired claims and stale pending work", async () => {
  const { getLiveQuizOperationsHealth } = await import("../src/lib/live-quiz/operations-health.ts");
  const now = new Date("2026-12-20T12:00:00.000Z");
  assert.equal(getLiveQuizOperationsHealth({
    runtimeEnabled: false, providerConfigured: false, deadLetterCount: 0,
    expiredClaimCount: 0, oldestPendingAt: null, now
  }).state, "DISABLED");
  assert.equal(getLiveQuizOperationsHealth({
    runtimeEnabled: true, providerConfigured: false, deadLetterCount: 0,
    expiredClaimCount: 0, oldestPendingAt: null, now
  }).state, "BLOCKED");
  assert.equal(getLiveQuizOperationsHealth({
    runtimeEnabled: true, providerConfigured: true, deadLetterCount: 0,
    expiredClaimCount: 0, oldestPendingAt: null, now
  }).state, "CONFIGURED_UNVERIFIED");
  assert.match(getLiveQuizOperationsHealth({
    runtimeEnabled: true, providerConfigured: true, deadLetterCount: 0,
    expiredClaimCount: 0, oldestPendingAt: null, now
  }).message, /have not been verified/);
  assert.equal(getLiveQuizOperationsHealth({
    runtimeEnabled: true, providerConfigured: true, deadLetterCount: 0,
    expiredClaimCount: 1, oldestPendingAt: null, now
  }).state, "ATTENTION");
  assert.equal(getLiveQuizOperationsHealth({
    runtimeEnabled: true, providerConfigured: true, deadLetterCount: 0,
    expiredClaimCount: 0, oldestPendingAt: new Date(now.getTime() - 120_000), now
  }).state, "ATTENTION");
  assert.equal(getLiveQuizOperationsHealth({
    runtimeEnabled: true, providerConfigured: true, deadLetterCount: 1,
    expiredClaimCount: 0, oldestPendingAt: null, now
  }).state, "CRITICAL");
});


test("stale-session expiry is a bounded atomic cancellation with durable history", async () => {
  const now = new Date("2026-12-20T12:00:00.000Z");
  const expectedCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1_000);
  const candidates = [
    { id: "session-waiting", eventSequence: 2, currentQuestionIndex: -1 },
    { id: "session-paused", eventSequence: 8, currentQuestionIndex: 3 }
  ];
  const updates = [];
  const events = [];
  const wakeups = [];
  let transactionCount = 0;
  let selectedSql = "";
  let selectedValues = [];

  const tx = {
    async $queryRawUnsafe(query, ...values) {
      selectedSql = query;
      selectedValues = values;
      return candidates;
    },
    lmsLiveQuizSession: {
      async update(input) {
        updates.push(input);
      }
    },
    lmsLiveQuizEvent: {
      async create(input) {
        events.push(input);
      }
    }
  };

  const expire = createStaleLiveQuizSessionExpirer(
    async work => {
      transactionCount += 1;
      return work(tx);
    },
    async (_transaction, sessionId, sequence) => {
      wakeups.push({ sessionId, sequence });
    }
  );

  const result = await expire(500, now);

  assert.equal(transactionCount, 1, "All state transitions must share one database transaction.");
  assert.match(selectedSql, /"status"::text IN \('WAITING', 'IN_PROGRESS', 'PAUSED'\)/);
  assert.match(selectedSql, /"updatedAt" <= \$1/);
  assert.match(selectedSql, /ORDER BY "updatedAt" ASC, "id" ASC/);
  assert.match(selectedSql, /LIMIT \$2\s+FOR UPDATE SKIP LOCKED/);
  assert.equal(selectedValues[0].toISOString(), expectedCutoff.toISOString());
  assert.equal(selectedValues[1], 5, "The service must cap its work to five sessions per run.");

  assert.deepEqual(updates, [
    {
      where: { id: "session-waiting" },
      data: { status: "CANCELLED", currentQuestionEndsAt: null, completedAt: now, eventSequence: 3 }
    },
    {
      where: { id: "session-paused" },
      data: { status: "CANCELLED", currentQuestionEndsAt: null, completedAt: now, eventSequence: 9 }
    }
  ]);
  assert.deepEqual(events.map(item => item.data), [
    {
      sessionId: "session-waiting",
      sequence: 3,
      eventType: "SESSION_CANCELLED",
      payload: {
        questionIndex: -1,
        questionKey: null,
        cancelledAt: now.toISOString(),
        reason: "STALE_SESSION_TIMEOUT"
      }
    },
    {
      sessionId: "session-paused",
      sequence: 9,
      eventType: "SESSION_CANCELLED",
      payload: {
        questionIndex: 3,
        questionKey: null,
        cancelledAt: now.toISOString(),
        reason: "STALE_SESSION_TIMEOUT"
      }
    }
  ]);
  assert.deepEqual(wakeups, [
    { sessionId: "session-waiting", sequence: 3 },
    { sessionId: "session-paused", sequence: 9 }
  ]);
  assert.deepEqual(result, {
    expiredSessions: 2,
    inactivityHours: 24,
    cutoffAt: expectedCutoff.toISOString()
  });
});

test("stale-session expiry handles empty batches, clamps limits, and rejects invalid timestamps", async () => {
  let requestedLimit;
  let writes = 0;
  const tx = {
    async $queryRawUnsafe(_query, _cutoff, limit) {
      requestedLimit = limit;
      return [];
    },
    lmsLiveQuizSession: { async update() { writes += 1; } },
    lmsLiveQuizEvent: { async create() { writes += 1; } }
  };
  const expire = createStaleLiveQuizSessionExpirer(
    work => work(tx),
    async () => { writes += 1; }
  );

  const now = new Date("2026-12-20T12:00:00.000Z");
  const result = await expire(Number.NaN, now);
  assert.equal(requestedLimit, 5, "A non-finite limit must fall back to the safe batch size.");
  assert.equal(result.expiredSessions, 0);
  assert.equal(writes, 0);
  await assert.rejects(() => expire(5, new Date("invalid")), /now must be a valid Date/);
});

test("protected scheduled maintenance expires stale sessions before outbox dispatch", () => {
  const route = readFileSync(new URL("../src/app/api/cron/live-quiz-outbox/route.ts", import.meta.url), "utf8");
  const authorizationGuard = route.indexOf("if (!isAuthorizedLiveQuizOutboxRequest");
  const staleExpiry = route.indexOf("expireStaleLiveQuizSessions(5)");
  const outboxDrain = route.indexOf("maintainAndDispatchPendingLiveQuizOutbox(25)");

  assert.ok(authorizationGuard >= 0, "The maintenance endpoint must retain its bearer authorization.");
  assert.ok(staleExpiry > authorizationGuard, "Expiry must run only after cron authorization.");
  assert.ok(outboxDrain > staleExpiry, "The outbox drain follows cancellation event creation.");
  assert.match(route, /expiredSessions:\s*staleSessionMaintenance\.expiredSessions/);
  assert.match(route, /staleSessionCutoffAt:\s*staleSessionMaintenance\.cutoffAt/);
});
