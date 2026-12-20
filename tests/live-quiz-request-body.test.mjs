import assert from "node:assert/strict";
import test from "node:test";
import { readBoundedLiveQuizJsonBody } from "../src/lib/live-quiz/request-body.ts";

const url = "https://live-quiz.test/api";

test("bounded Live Quiz reader parses small JSON payloads", async () => {
  const request = new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "start" })
  });
  assert.deepEqual(await readBoundedLiveQuizJsonBody(request, 1_024), {
    ok: true,
    value: { action: "start" }
  });
});

test("bounded Live Quiz reader rejects oversized declared Content-Length before parsing", async () => {
  const request = new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": "2048"
    },
    body: JSON.stringify({ action: "start" })
  });
  assert.deepEqual(await readBoundedLiveQuizJsonBody(request, 1_024), {
    ok: false,
    reason: "TOO_LARGE"
  });
});

test("bounded Live Quiz reader rejects oversized streamed bodies without Content-Length", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"action":"start"}'));
      controller.enqueue(new Uint8Array(1_100));
      controller.close();
    }
  });
  const request = new Request(url, {
    method: "POST",
    body: stream,
    duplex: "half"
  });
  assert.deepEqual(await readBoundedLiveQuizJsonBody(request, 1_024), {
    ok: false,
    reason: "TOO_LARGE"
  });
});

test("bounded Live Quiz reader counts UTF-8 bytes rather than JavaScript characters", async () => {
  const body = JSON.stringify({ answer: "電" });
  const request = new Request(url, { method: "POST", body });
  assert.deepEqual(await readBoundedLiveQuizJsonBody(request, 16), {
    ok: true,
    value: { answer: "電" }
  });
  const tooSmall = new Request(url, { method: "POST", body });
  assert.deepEqual(await readBoundedLiveQuizJsonBody(tooSmall, 15), {
    ok: false,
    reason: "TOO_LARGE"
  });
});

test("bounded Live Quiz reader distinguishes empty and invalid JSON bodies", async () => {
  const empty = new Request(url, { method: "POST" });
  assert.deepEqual(await readBoundedLiveQuizJsonBody(empty, 1_024), {
    ok: false,
    reason: "EMPTY"
  });

  const invalid = new Request(url, { method: "POST", body: "{not json" });
  assert.deepEqual(await readBoundedLiveQuizJsonBody(invalid, 1_024), {
    ok: false,
    reason: "INVALID_JSON"
  });
});

test("bounded Live Quiz reader rejects invalid byte ceilings", async () => {
  const request = new Request(url, { method: "POST", body: "{}" });
  await assert.rejects(readBoundedLiveQuizJsonBody(request, 0), RangeError);
});
