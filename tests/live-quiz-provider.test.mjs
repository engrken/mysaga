import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createUpstashLiveQuizTransport } from "../src/lib/live-quiz/upstash-redis-transport.ts";
import { isLiveQuizRuntimeEnabled } from "../src/lib/live-quiz/feature-flags.ts";
import { createLiveQuizEventStreamResponse } from "../src/lib/live-quiz/event-stream.ts";
import { subscribeLiveQuizResume } from "../src/lib/live-quiz/client-recovery.ts";
import { addKeyboardLiveQuizImageMarker, LIVE_QUIZ_MAX_IMAGE_MARKERS, moveLastLiveQuizImageMarker } from "../src/lib/live-quiz/image-marking.ts";
import {
  pendingLiveQuizAnswerFailureMessage,
  shouldRetainPendingLiveQuizAnswer
} from "../src/lib/live-quiz/answer-queue-policy.ts";

const env = { url: "https://test-live-quiz.upstash.io", token: "test-server-token" };

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const source = relative => readFileSync(resolve(root, relative), "utf8");


test("image marking uses one native keyboard activation and caps client markers at the server limit", () => {
  const first = addKeyboardLiveQuizImageMarker([]);
  assert.deepEqual(first, [{ x: 50, y: 50 }]);

  const atLimit = Array.from({ length: LIVE_QUIZ_MAX_IMAGE_MARKERS }, (_, index) => ({
    x: index % 101,
    y: index % 101
  }));
  assert.equal(addKeyboardLiveQuizImageMarker(atLimit), atLimit,
    "The helper must not append a 101st marker.");

  const moved = moveLastLiveQuizImageMarker([{ x: 50, y: 50 }], "ArrowRight");
  assert.deepEqual(moved, [{ x: 52, y: 50 }]);

  const client = source("src/components/lms/LiveQuizClient.tsx");
  const imageTarget = client.indexOf('aria-label="Image marking target area"');
  const imageStart = client.lastIndexOf('question.questionType === "IMAGE_MARKING"', imageTarget);
  const imageEnd = client.indexOf('question.questionType === "RANGE_SLIDER"', imageTarget);
  assert.ok(imageTarget >= 0 && imageStart >= 0 && imageEnd > imageStart);
  const imageControl = client.slice(imageStart, imageEnd);
  assert.match(imageControl, /disabled=\{!canAnswer \|\| disabled \|\| \(Array\.isArray\(selectedAnswer\) && selectedAnswer\.length >= LIVE_QUIZ_MAX_IMAGE_MARKERS\)\}/);
  assert.match(imageControl, /event\.detail === 0[\s\S]*?addKeyboardLiveQuizImageMarker\(points\)/);
  assert.match(imageControl, /moveLastLiveQuizImageMarker\(points, event\.key\)/);
  assert.doesNotMatch(imageControl, /event\.key === "Enter"|event\.key === " "/,
    "Enter/Space must use the native button click once, not a parallel keydown insertion.");
});

test("queued student answers survive auth expiry and temporary HTTP failures", () => {
  for (const status of [undefined, 401, 403, 404, 408, 423, 429, 500, 503]) {
    assert.equal(shouldRetainPendingLiveQuizAnswer(status), true,
      `HTTP ${status ?? "network"} failures must not erase an unconfirmed local answer.`);
  }
  for (const status of [400, 409, 413, 422]) {
    assert.equal(shouldRetainPendingLiveQuizAnswer(status), false,
      `HTTP ${status} is a terminal response for this queued payload.`);
  }
  assert.match(pendingLiveQuizAnswerFailureMessage(401) ?? "", /same student account/i);
  assert.match(pendingLiveQuizAnswerFailureMessage(403) ?? "", /student account that joined/i);
  assert.match(pendingLiveQuizAnswerFailureMessage(404) ?? "", /original student account/i);
  assert.equal(pendingLiveQuizAnswerFailureMessage(503), null);
});

test("offline resume reads the participant IndexedDB queue before deciding whether it can send", () => {
  const client = source("src/components/lms/LiveQuizClient.tsx");
  const syncStart = client.indexOf("const syncPending = useCallback");
  const syncEnd = client.indexOf("const pollEvents =", syncStart);
  assert.ok(syncStart >= 0 && syncEnd > syncStart, "Student pending-answer sync must remain a bounded callback.");
  const sync = client.slice(syncStart, syncEnd);
  const queueRead = sync.indexOf("getPendingLiveQuizAnswers(sessionId, participantId)");
  const onlineCheck = sync.indexOf("if (!navigator.onLine)");
  assert.ok(queueRead >= 0 && onlineCheck > queueRead,
    "Offline clients must enumerate durable answers before skipping network submission.");
  assert.match(sync, /setPendingAnswerCount\(pending\.length\)/);
  assert.match(sync, /if \(currentStillQueued\)[\s\S]*?setAnswerState\([\s\S]*?"queued"/);
});

test("terminal queue reconciliation reports outcomes for earlier questions without a current prompt", () => {
  const client = source("src/components/lms/LiveQuizClient.tsx");
  const syncStart = client.indexOf("const syncPending = useCallback");
  const syncEnd = client.indexOf("const pollEvents =", syncStart);
  assert.ok(syncStart >= 0 && syncEnd > syncStart);
  const sync = client.slice(syncStart, syncEnd);
  assert.match(sync, /SAGA confirmed this previously saved answer/);
  assert.match(sync, /This duplicate retry was not applied/);
  assert.match(sync, /result\.receipt\.idempotencyKey === item\.idempotencyKey/);
  assert.match(sync, /An earlier saved answer was not accepted:/);
  assert.match(sync, /await acknowledgeLiveQuizAnswer\(item\.idempotencyKey\)/);
});

test("student can explicitly discard only the current participant queue after a second confirmation", () => {
  const client = source("src/components/lms/LiveQuizClient.tsx");
  const queue = source("src/lib/live-quiz/offline-answer-queue.ts");
  assert.match(client, /pendingAnswerCount > 0/);
  assert.match(client, /onClick=\{\(\) => setConfirmDiscardPending\(true\)\}/);
  assert.match(client, /Confirm discard local copies/);
  assert.match(client, /Keep saved answers/);
  assert.match(client, /clearPendingLiveQuizAnswers\(session\.id, participantId\)/);
  assert.match(client, /getPendingLiveQuizAnswers\(session\.id, participantId\)/);
  assert.match(client, /if \(discardingPendingRef\.current \|\| discardingPending/);
  assert.match(client, /discardingPendingRef\.current = true/);
  assert.match(client, /if \(syncingRef\.current\)/);
  assert.match(client, /cannot undo any answer SAGA has recorded/i);
  assert.match(client, /A request may already have reached SAGA, or may still finish in another open tab/i);
  assert.match(queue, /index\(SESSION_PARTICIPANT_INDEX\)\.getAllKeys\(IDBKeyRange\.only\(\[sessionId, participantId\]\)\)/,
    "The clear operation must select keys from the exact session/participant composite index.");
});

test("browser resume synchronizes only when visible and removes both listeners", () => {
  const documentTarget = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const windowTarget = new EventTarget();
  let resumes = 0;
  const unsubscribe = subscribeLiveQuizResume(documentTarget, windowTarget, () => { resumes += 1; });

  documentTarget.dispatchEvent(new Event("visibilitychange"));
  windowTarget.dispatchEvent(new Event("pageshow"));
  assert.equal(resumes, 0, "Hidden tabs must not trigger recovery requests.");

  documentTarget.visibilityState = "visible";
  documentTarget.dispatchEvent(new Event("visibilitychange"));
  assert.equal(resumes, 1, "Returning to a visible tab must immediately request replay/presence recovery.");

  documentTarget.visibilityState = "hidden";
  windowTarget.dispatchEvent(new Event("pageshow"));
  assert.equal(resumes, 1, "A pageshow event is ignored when the document is not visible.");

  documentTarget.visibilityState = "visible";
  windowTarget.dispatchEvent(new Event("pageshow"));
  assert.equal(resumes, 2, "A browser restored from the back-forward cache must reconcile immediately.");

  unsubscribe();
  documentTarget.dispatchEvent(new Event("visibilitychange"));
  windowTarget.dispatchEvent(new Event("pageshow"));
  assert.equal(resumes, 2, "Unmounting must remove visibility and pageshow listeners.");
});

test("student queue reconciliation retains auth failures and surfaces older unsynced answers", () => {
  const client = source("src/components/lms/LiveQuizClient.tsx");
  assert.match(client, /shouldRetainPendingLiveQuizAnswer\(status\)/);
  assert.match(client, /pendingLiveQuizAnswerFailureMessage\(status\)/);
  assert.match(client, /One or more earlier answers are still saved on this device/);
  const retainedBranch = client.indexOf("if (shouldRetainPendingLiveQuizAnswer(status))");
  const acknowledgeBranch = client.indexOf("await acknowledgeLiveQuizAnswer(item.idempotencyKey)", retainedBranch);
  assert.ok(retainedBranch >= 0 && acknowledgeBranch > retainedBranch,
    "Answer deletion must occur only after a definitive rejection, never in the retained-failure branch.");
});

test("teacher and student Live Quiz clients reconcile after tab resume without overlapping heartbeats", () => {
  const client = source("src/components/lms/LiveQuizClient.tsx");
  assert.equal((client.match(/subscribeLiveQuizResume\(document, window/g) ?? []).length, 3,
    "Host replay, student replay/answer outbox, and student presence each subscribe to browser resume.");
  assert.match(client, /let heartbeatInFlight = false/);
  assert.match(client, /if \(!navigator\.onLine \|\| heartbeatInFlight\) return/);
  assert.match(client, /\.finally\(\(\) => \{\s*heartbeatInFlight = false;/);
});

test("Upstash publish sends only a session and sequence hint with server credentials", async () => {
  let captured;
  const transport = createUpstashLiveQuizTransport({
    ...env,
    fetcher: async (url, init) => {
      captured = { url: String(url), init };
      return new Response(JSON.stringify({ result: 1 }), { status: 200 });
    }
  });
  assert.equal(await transport.publish("school_1", "session_123", 42), true);
  const url = new URL(captured.url);
  assert.equal(url.pathname, "/publish/saga%3Alive-quiz%3Aschool_1%3Asession_123/%7B%22sessionId%22%3A%22session_123%22%2C%22eventSequence%22%3A42%7D");
  assert.equal(captured.init.headers.Authorization, "Bearer test-server-token");
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.body, undefined);
  assert.doesNotMatch(captured.url, /student|answer|question|grade/i);
});

test("invalid configuration and invalid wake-up input fail closed without network access", async () => {
  let calls = 0;
  const fetcher = async () => { calls += 1; return new Response("{}", { status: 200 }); };
  const disabled = createUpstashLiveQuizTransport({ url: "http://insecure.example", token: "secret", fetcher });
  assert.equal(disabled.configured, false);
  assert.equal(await disabled.publish("school_1", "session_123", 1), false);
  const enabled = createUpstashLiveQuizTransport({ ...env, fetcher });
  assert.equal(await enabled.publish("school_1", "session_123", -1), false);
  assert.equal(await enabled.publish("school_1", "session_123", 1.25), false);
  assert.equal(await enabled.publish("", "session_123", 1), false);
  assert.equal(calls, 0);
});

test("subscription accepts only same-session sequence-only messages", async () => {
  const seen = [];
  const channel = "saga:live-quiz:school_1:session_123";
  const body = [
    "data: subscribe," + channel + ",1",
    "data: message," + channel + ",{\"sessionId\":\"session_123\",\"eventSequence\":7}",
    "data: message," + channel + ",{\"sessionId\":\"other_session\",\"eventSequence\":8}",
    "data: message," + channel + ",{\"sessionId\":\"session_123\",\"eventSequence\":9,\"answer\":\"private\"}",
    "data: message," + channel + ",{\"sessionId\":\"session_123\",\"eventSequence\":10}"
  ].join("\n") + "\n\n";
  const transport = createUpstashLiveQuizTransport({
    ...env,
    fetcher: async (url, init) => {
      assert.match(String(url), /\/subscribe\//);
      assert.equal(init.headers.Authorization, "Bearer test-server-token");
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
  });
  await transport.subscribe("school_1", "session_123", new AbortController().signal, () => seen.push("wake"));
  assert.deepEqual(seen, ["wake", "wake"]);
});

test("SSE bridge reads PostgreSQL on provider hints without idle polling", async () => {
  let currentSequence = 1;
  let sessionReads = 0;
  let sessionReadsBeforeHint = null;
  const decoder = new TextDecoder();
  const store = {
    countParticipants: async () => 3,
    countConnectedParticipants: async () => 2,
    findSession: async () => {
      sessionReads += 1;
      return {
        id: "session_123",
        status: "IN_PROGRESS",
        currentQuestionIndex: 0,
        eventSequence: currentSequence
      };
    },
    subscribe: async (_sessionId, _schoolId, _signal, onHint) => {
      // Hold the provider quiet long enough to detect an accidental idle
      // database-poll loop before delivering a real sequence wake-up.
      await new Promise(resolve => setTimeout(resolve, 100));
      sessionReadsBeforeHint = sessionReads;
      currentSequence = 2;
      onHint();
    }
  };
  const request = new Request("http://localhost/events", { headers: { accept: "text/event-stream" } });
  const response = createLiveQuizEventStreamResponse(request, {
    sessionId: "session_123",
    schoolId: "school_1",
    initialSession: { id: "session_123", status: "IN_PROGRESS", currentQuestionIndex: 0, eventSequence: 1 },
    store,
    timing: { windowMs: 2_000, pollMs: 20, presenceRefreshMs: 1_000, heartbeatMs: 1_000 }
  });
  const reader = response.body.getReader();
  const snapshots = [];
  let buffer = "";
  while (snapshots.length < 2) {
    const { done, value } = await reader.read();
    assert.equal(done, false);
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const data = block.split(/\r?\n/).find(line => line.startsWith("data: "));
      if (data) snapshots.push(JSON.parse(data.slice(6)).session.eventSequence);
    }
  }
  await reader.cancel();
  assert.deepEqual(snapshots, [1, 2]);
  assert.equal(sessionReadsBeforeHint, 0,
    "A configured provider must remain idle without querying PostgreSQL before the first wake-up.");
  assert.equal(sessionReads, 1,
    "A provider-backed stream must query PostgreSQL once for the actual hint, not on every idle poll interval.");

  let providerFailureReads = 0;
  const failedProviderResponse = createLiveQuizEventStreamResponse(request, {
    sessionId: "session_123",
    schoolId: "school_1",
    initialSession: { id: "session_123", status: "IN_PROGRESS", currentQuestionIndex: 0, eventSequence: 1 },
    store: {
      countParticipants: async () => 1,
      countConnectedParticipants: async () => 1,
      findSession: async () => {
        providerFailureReads += 1;
        return { id: "session_123", status: "IN_PROGRESS", currentQuestionIndex: 0, eventSequence: 1 };
      },
      subscribe: async () => { throw new Error("provider unavailable"); }
    },
    timing: { windowMs: 500, pollMs: 20, presenceRefreshMs: 1_000, heartbeatMs: 100 }
  });
  const failedProviderReader = failedProviderResponse.body.getReader();
  let failedStreamClosed = false;
  const closeDeadline = Date.now() + 500;
  while (!failedStreamClosed && Date.now() < closeDeadline) {
    let timeoutHandle;
    const next = await Promise.race([
      failedProviderReader.read(),
      new Promise(resolve => {
        timeoutHandle = setTimeout(() => resolve(null), Math.max(1, closeDeadline - Date.now()));
      })
    ]);
    clearTimeout(timeoutHandle);
    if (next === null) break;
    if (next.done) failedStreamClosed = true;
  }
  assert.equal(failedStreamClosed, true,
    "A failed provider subscription should close promptly so the browser can enter its durable JSON replay fallback.");
  assert.equal(providerFailureReads, 0,
    "A provider-backed stream must not silently switch to recurring database polling after provider failure.");

  let fallbackSequence = 1;
  let fallbackReads = 0;
  const fallbackResponse = createLiveQuizEventStreamResponse(request, {
    sessionId: "session_123",
    schoolId: "school_1",
    initialSession: { id: "session_123", status: "IN_PROGRESS", currentQuestionIndex: 0, eventSequence: 1 },
    store: {
      countParticipants: async () => 1,
      countConnectedParticipants: async () => 1,
      findSession: async () => {
        fallbackReads += 1;
        return { id: "session_123", status: "IN_PROGRESS", currentQuestionIndex: 0, eventSequence: fallbackSequence };
      }
    },
    timing: { windowMs: 600, pollMs: 25, presenceRefreshMs: 1_000, heartbeatMs: 1_000 }
  });
  const fallbackReader = fallbackResponse.body.getReader();
  let fallbackBuffer = "";
  const firstFallbackChunk = await fallbackReader.read();
  assert.equal(firstFallbackChunk.done, false);
  fallbackBuffer += decoder.decode(firstFallbackChunk.value, { stream: true });
  await new Promise(resolve => setTimeout(resolve, 40));
  fallbackSequence = 3;
  const fallbackDeadline = Date.now() + 300;
  let sawFallbackSequence = fallbackBuffer.includes('"eventSequence":3');
  while (!sawFallbackSequence && Date.now() < fallbackDeadline) {
    const { done, value } = await fallbackReader.read();
    if (done) break;
    fallbackBuffer += decoder.decode(value, { stream: true });
    sawFallbackSequence = fallbackBuffer.includes('"eventSequence":3');
  }
  await fallbackReader.cancel();
  assert.equal(sawFallbackSequence, true,
    "The bounded PostgreSQL polling mode must remain available when no provider is configured.");
  assert.ok(fallbackReads > 0);
});


test("SSE fallback wait is clamped to the short stream window", async () => {
  let databasePolls = 0;
  const initialSession = {
    id: "session_deadline",
    status: "IN_PROGRESS",
    currentQuestionIndex: 0,
    eventSequence: 1
  };
  const response = createLiveQuizEventStreamResponse(
    new Request("http://localhost/events", { headers: { accept: "text/event-stream" } }),
    {
      sessionId: initialSession.id,
      schoolId: "school_1",
      initialSession,
      store: {
        countParticipants: async () => 1,
        countConnectedParticipants: async () => 1,
        findSession: async () => {
          databasePolls += 1;
          return initialSession;
        }
      },
      timing: { windowMs: 100, pollMs: 500, presenceRefreshMs: 50, heartbeatMs: 50 }
    }
  );
  const reader = response.body.getReader();
  while (true) {
    const { done } = await reader.read();
    if (done) break;
  }
  assert.equal(databasePolls, 0, "A fallback wait longer than the remaining stream window must close without polling past the deadline.");
});


test("Live Quiz event writers enqueue same-transaction sequence hints", () => {
  const creation = source("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  const join = source("src/app/api/lms/live-quiz/join/route.ts");
  const control = source("src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts");
  const answers = source("src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts");
  const leave = source("src/app/api/lms/live-quiz/sessions/[sessionId]/leave/route.ts");
  const heartbeat = source("src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts");

  for (const route of [creation, join, control, answers, leave, heartbeat]) {
    assert.match(route, /enqueueLiveQuizWakeup\(tx,/);
    assert.match(route, /dispatchPendingLiveQuizOutbox/);
  }
  assert.match(creation, /enqueueLiveQuizWakeup\(tx, created\.id, 1\)/);
  assert.match(join, /enqueueLiveQuizWakeup\(tx, session\.id, sequence\)/);
  assert.match(control, /if \(sequence > session\.eventSequence\)\s*\{\s*await enqueueLiveQuizWakeup\(tx, session\.id, sequence\)/);
  assert.match(answers, /enqueueLiveQuizWakeup\(tx, session\.id, leaderboardEventSequence\)/);
  assert.match(leave, /enqueueLiveQuizWakeup\(tx, session\.id, eventSequence\)/);
  assert.match(heartbeat, /if \(wasDisconnected\)[\s\S]*?enqueueLiveQuizWakeup\(tx, session\.id, eventSequence\)/);
  assert.match(heartbeat, /wakeupSequence: wasDisconnected \? eventSequence : null/);
});



test("production activation requires a valid secure Upstash REST transport", () => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
    joinSecret: process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET
  };
  try {
    process.env.NODE_ENV = "production";
    process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET = "ci-live-quiz-join-code-secret-at-least-32-bytes";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    assert.equal(isLiveQuizRuntimeEnabled("true"), false);

    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.com";
    process.env.UPSTASH_REDIS_REST_TOKEN = "ci-only-provider-token";
    assert.equal(isLiveQuizRuntimeEnabled("true"), true);

    delete process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET;
    assert.equal(isLiveQuizRuntimeEnabled("true"), false);

    process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET = "short";
    assert.equal(isLiveQuizRuntimeEnabled("true"), false);

    process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET = "ci-live-quiz-join-code-secret-at-least-32-bytes";
    process.env.UPSTASH_REDIS_REST_URL = "http://redis.example.com";
    assert.equal(isLiveQuizRuntimeEnabled("true"), false);
  } finally {
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.url === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = previous.url;
    if (previous.token === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = previous.token;
    if (previous.joinSecret === undefined) delete process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET;
    else process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET = previous.joinSecret;
  }
});


function createHintCounter() {
  let count = 0;
  const waiters = [];
  return {
    get count() { return count; },
    notify() {
      count += 1;
      for (let index = waiters.length - 1; index >= 0; index -= 1) {
        if (count >= waiters[index].target) {
          waiters[index].resolve(count);
          waiters.splice(index, 1);
        }
      }
    },
    waitFor(target) {
      if (count >= target) return Promise.resolve(count);
      return new Promise(resolve => waiters.push({ target, resolve }));
    }
  };
}

function createFakeUpstashRestProvider() {
  const encoder = new TextEncoder();
  const channels = new Map();
  const publishedMessages = [];
  let available = true;

  const getSubscribers = channel => {
    if (!channels.has(channel)) channels.set(channel, new Set());
    return channels.get(channel);
  };

  const fetcher = async (rawUrl, init = {}) => {
    const url = new URL(String(rawUrl));
    const [operation, encodedChannel, encodedPayload] = url.pathname
      .split("/")
      .filter(Boolean);
    assert.equal(init.headers?.Authorization, "Bearer test-server-token",
      "Every provider request must use the server-only credential.");

    if (!available) {
      return new Response(JSON.stringify({ error: "provider unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" }
      });
    }

    const channel = decodeURIComponent(encodedChannel ?? "");
    if (operation === "publish") {
      const payload = JSON.parse(decodeURIComponent(encodedPayload ?? ""));
      publishedMessages.push({ channel, payload });
      const frame = encoder.encode("data: message," + channel + "," + JSON.stringify(payload) + "\n\n");
      let delivered = 0;
      for (const subscriber of [...(channels.get(channel) ?? [])]) {
        subscriber.controller.enqueue(frame);
        delivered += 1;
      }
      return new Response(JSON.stringify({ result: delivered }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (operation === "subscribe") {
      let subscriber;
      let abortHandler;
      const signal = init.signal;
      const remove = () => {
        if (!subscriber) return;
        channels.get(channel)?.delete(subscriber);
        if (channels.get(channel)?.size === 0) channels.delete(channel);
        if (abortHandler) signal?.removeEventListener("abort", abortHandler);
        abortHandler = undefined;
      };
      const stream = new ReadableStream({
        start(controller) {
          subscriber = { controller };
          getSubscribers(channel).add(subscriber);
          controller.enqueue(encoder.encode("data: subscribe," + channel + ",1\n\n"));
          abortHandler = () => {
            remove();
            try { controller.close(); } catch {}
          };
          if (signal?.aborted) abortHandler();
          else signal?.addEventListener("abort", abortHandler, { once: true });
        },
        cancel() {
          remove();
        }
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" }
      });
    }

    return new Response(JSON.stringify({ error: "unknown operation" }), { status: 404 });
  };

  return {
    fetcher,
    publishedMessages,
    setAvailable(value) { available = value; },
    subscriberCount(channel) { return channels.get(channel)?.size ?? 0; }
  };
}

test("independent provider instances fan out sequence hints, isolate channels, and recover after a publish outage", async () => {
  const broker = createFakeUpstashRestProvider();
  const publisher = createUpstashLiveQuizTransport({ ...env, fetcher: broker.fetcher });
  const hostInstance = createUpstashLiveQuizTransport({ ...env, fetcher: broker.fetcher });
  const studentInstance = createUpstashLiveQuizTransport({ ...env, fetcher: broker.fetcher });
  const otherSchoolInstance = createUpstashLiveQuizTransport({ ...env, fetcher: broker.fetcher });
  const otherSessionInstance = createUpstashLiveQuizTransport({ ...env, fetcher: broker.fetcher });

  const roomChannel = "saga:live-quiz:school_1:session_123";
  const otherSchoolChannel = "saga:live-quiz:school_2:session_123";
  const otherSessionChannel = "saga:live-quiz:school_1:session_456";
  const hostHints = createHintCounter();
  const studentHints = createHintCounter();
  const otherSchoolHints = createHintCounter();
  const otherSessionHints = createHintCounter();

  const hostAbort = new AbortController();
  const studentAbort = new AbortController();
  const otherSchoolAbort = new AbortController();
  const otherSessionAbort = new AbortController();

  const subscriptions = [
    hostInstance.subscribe("school_1", "session_123", hostAbort.signal, () => hostHints.notify()),
    studentInstance.subscribe("school_1", "session_123", studentAbort.signal, () => studentHints.notify()),
    otherSchoolInstance.subscribe("school_2", "session_123", otherSchoolAbort.signal, () => otherSchoolHints.notify()),
    otherSessionInstance.subscribe("school_1", "session_456", otherSessionAbort.signal, () => otherSessionHints.notify())
  ];

  try {
    assert.equal(broker.subscriberCount(roomChannel), 2,
      "Two separate application instances should be attached to the same school/session channel.");
    assert.equal(broker.subscriberCount(otherSchoolChannel), 1);
    assert.equal(broker.subscriberCount(otherSessionChannel), 1);

    broker.setAvailable(false);
    assert.equal(await publisher.publish("school_1", "session_123", 20), false,
      "A provider outage must be reported to the outbox publisher.");
    assert.equal(hostHints.count, 0);
    assert.equal(studentHints.count, 0);

    broker.setAvailable(true);
    assert.equal(await publisher.publish("school_1", "session_123", 22), true);
    await Promise.all([hostHints.waitFor(1), studentHints.waitFor(1)]);
    assert.equal(await publisher.publish("school_1", "session_123", 21), true,
      "An out-of-order sequence hint must still wake subscribers to consult durable PostgreSQL replay.");
    assert.equal(await publisher.publish("school_1", "session_123", 22), true,
      "A duplicate sequence hint must remain a harmless wake-up.");
    await Promise.all([hostHints.waitFor(3), studentHints.waitFor(3)]);

    assert.equal(hostHints.count, 3);
    assert.equal(studentHints.count, 3);
    assert.equal(otherSchoolHints.count, 0,
      "A subscriber for another school must not receive this school's notification.");
    assert.equal(otherSessionHints.count, 0,
      "A subscriber for another session must not receive this session's notification.");
    assert.deepEqual(broker.publishedMessages.map(item => item.payload), [
      { sessionId: "session_123", eventSequence: 22 },
      { sessionId: "session_123", eventSequence: 21 },
      { sessionId: "session_123", eventSequence: 22 }
    ]);
    assert.deepEqual(broker.publishedMessages.map(item => item.channel), [
      roomChannel, roomChannel, roomChannel
    ]);
  } finally {
    hostAbort.abort();
    studentAbort.abort();
    otherSchoolAbort.abort();
    otherSessionAbort.abort();
    await Promise.all(subscriptions);
  }

  assert.equal(broker.subscriberCount(roomChannel), 0,
    "Disconnected application instances must release provider subscriptions.");
  assert.equal(broker.subscriberCount(otherSchoolChannel), 0);
  assert.equal(broker.subscriberCount(otherSessionChannel), 0);
});
