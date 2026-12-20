import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createUpstashLiveQuizTransport } from "../src/lib/live-quiz/upstash-redis-transport.ts";
import { isLiveQuizRuntimeEnabled } from "../src/lib/live-quiz/feature-flags.ts";
import { createLiveQuizEventStreamResponse } from "../src/lib/live-quiz/event-stream.ts";

const env = { url: "https://test-live-quiz.upstash.io", token: "test-server-token" };

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const source = relative => readFileSync(resolve(root, relative), "utf8");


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

test("SSE bridge re-reads PostgreSQL on provider hints and tolerates provider failure", async () => {
  let currentSequence = 1;
  const decoder = new TextDecoder();
  const store = {
    countParticipants: async () => 3,
    countConnectedParticipants: async () => 2,
    findSession: async () => ({
      id: "session_123",
      status: "IN_PROGRESS",
      currentQuestionIndex: 0,
      eventSequence: currentSequence
    }),
    subscribe: async (_sessionId, _schoolId, _signal, onHint) => {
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
    timing: { windowMs: 2_000, pollMs: 100, presenceRefreshMs: 1_000, heartbeatMs: 1_000 }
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

  let fallbackSequence = 1;
  const fallbackStore = {
    ...store,
    subscribe: async () => { throw new Error("provider unavailable"); },
    findSession: async () => ({ id: "session_123", status: "IN_PROGRESS", currentQuestionIndex: 0, eventSequence: fallbackSequence })
  };
  const fallbackResponse = createLiveQuizEventStreamResponse(request, {
    sessionId: "session_123",
    schoolId: "school_1",
    initialSession: { id: "session_123", status: "IN_PROGRESS", currentQuestionIndex: 0, eventSequence: 1 },
    store: fallbackStore,
    timing: { windowMs: 500, pollMs: 30, presenceRefreshMs: 1_000, heartbeatMs: 1_000 }
  });
  const fallbackReader = fallbackResponse.body.getReader();
  await fallbackReader.read();
  await new Promise(resolve => setTimeout(resolve, 40));
  fallbackSequence = 3;
  let fallbackBuffer = "";
  const deadline = Date.now() + 250;
  let sawFallbackSequence = false;
  while (!sawFallbackSequence && Date.now() < deadline) {
    const { done, value } = await fallbackReader.read();
    if (done) break;
    fallbackBuffer += decoder.decode(value, { stream: true });
    sawFallbackSequence = fallbackBuffer.includes('"eventSequence":3');
  }
  await fallbackReader.cancel();
  assert.equal(sawFallbackSequence, true);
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
