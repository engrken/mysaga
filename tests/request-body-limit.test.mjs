import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  InvalidRequestBodyError,
  readJsonBodyLimited,
  readTextBodyLimited,
  readFormDataLimited,
  RequestBodyTooLargeError,
} from "../src/lib/request-body.ts";

const url = "https://my.sagaportal.online/api/auth/login";

test("accepts valid JSON within the byte limit", async () => {
  const request = new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "teacher@example.edu" }),
  });
  assert.deepEqual(await readJsonBodyLimited(request, 2048), {
    email: "teacher@example.edu",
  });
});

test("rejects a body whose streamed bytes exceed the limit", async () => {
  const request = new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ data: "x".repeat(2100) }),
  });
  await assert.rejects(readJsonBodyLimited(request, 2048), RequestBodyTooLargeError);
});

test("counts UTF-8 bytes rather than JavaScript characters", async () => {
  const request = new Request(url, {
    method: "POST",
    body: JSON.stringify({ value: "😀".repeat(100) }),
  });
  await assert.rejects(readJsonBodyLimited(request, 250), RequestBodyTooLargeError);
});

test("rejects malformed JSON and an absent body", async () => {
  const invalid = new Request(url, { method: "POST", body: "{invalid" });
  await assert.rejects(readJsonBodyLimited(invalid, 2048), InvalidRequestBodyError);
  const empty = new Request(url, { method: "POST" });
  await assert.rejects(readJsonBodyLimited(empty, 2048), InvalidRequestBodyError);
});


test("accepts multipart form data within the streamed byte limit", async () => {
  const form = new FormData();
  form.set("kind", "profile");
  form.set("file", new File([new Uint8Array([1, 2, 3])], "avatar.png", { type: "image/png" }));
  const request = new Request(url, { method: "POST", body: form });
  const parsed = await readFormDataLimited(request, 4096);
  assert.equal(parsed.get("kind"), "profile");
  const file = parsed.get("file");
  assert.ok(file instanceof File);
  assert.equal(file.size, 3);
});

test("rejects oversized chunked multipart bodies before invoking formData parsing", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(40));
      controller.enqueue(new Uint8Array(40));
      controller.close();
    }
  });
  const request = new Request(url, {
    method: "POST",
    headers: { "content-type": "multipart/form-data; boundary=bounded-test" },
    body: stream,
    duplex: "half"
  });
  await assert.rejects(readFormDataLimited(request, 64), RequestBodyTooLargeError);
});


test("Engineering HQ schedule form and score endpoints cap streamed bytes before parsing", () => {
  const route = readFileSync(
    new URL("../src/app/api/teacher/hq-schedule/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(route, /MAX_SCHEDULE_FORM_BODY_BYTES = 4 \* 1024/);
  assert.match(route, /readFormDataLimited\(request, MAX_SCHEDULE_FORM_BODY_BYTES\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /RequestBodyTooLargeError[\s\S]{0,200}?413/);

  assert.match(route, /MAX_SCORE_REQUEST_BODY_BYTES = 175_000/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_SCORE_REQUEST_BODY_BYTES\)/);
  assert.match(route, /The score request is too large/);
  assert.doesNotMatch(route, /request\.formData\(\)/);
  assert.doesNotMatch(route, /request\.text\(\)/);
});


test("readTextBodyLimited enforces the actual streamed UTF-8 byte count", async () => {
  const valid = new Request(url, {
    method: "POST",
    body: JSON.stringify({ message: "hello" }),
  });
  assert.equal(await readTextBodyLimited(valid, 64), JSON.stringify({ message: "hello" }));

  const unicode = new Request(url, {
    method: "POST",
    body: "😀",
  });
  await assert.rejects(readTextBodyLimited(unicode, 3), RequestBodyTooLargeError);

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(32));
      controller.enqueue(new Uint8Array(33));
      controller.close();
    }
  });
  const chunked = new Request(url, { method: "POST", body: stream, duplex: "half" });
  await assert.rejects(readTextBodyLimited(chunked, 64), RequestBodyTooLargeError);
});

test("readTextBodyLimited preserves an empty body as an empty string", async () => {
  const empty = new Request(url, { method: "POST" });
  assert.equal(await readTextBodyLimited(empty, 64), "");
});

test("Virtual Assistant and Live Quiz feedback cap streamed text before parsing", () => {
  const assistant = readFileSync(
    new URL("../src/app/api/teacher/subjects/[subjectId]/assistant/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(assistant, /readTextBodyLimited\(request, 4_000\)/);
  assert.match(assistant, /RequestBodyTooLargeError/);
  assert.match(assistant, /payload_too_large/);
  assert.doesNotMatch(assistant, /request\.text\(\)/);
  assert.doesNotMatch(assistant, /contentLength/);

  const feedback = readFileSync(
    new URL("../src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(feedback, /readTextBodyLimited\(request, 6_000\)/);
  assert.match(feedback, /RequestBodyTooLargeError/);
  assert.match(feedback, /The feedback payload is empty or too large/);
  assert.doesNotMatch(feedback, /request\.text\(\)/);
});


test("grade-verification recipient selection and ISO export cap streamed request bodies", () => {
  const gradeEmail = readFileSync(
    new URL("../src/app/api/teacher/subjects/[subjectId]/email-verified/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(gradeEmail, /readTextBodyLimited\(request, 128_000\)/);
  assert.match(gradeEmail, /RequestBodyTooLargeError/);
  assert.match(gradeEmail, /InvalidRequestBodyError/);
  assert.match(gradeEmail, /status: 413/);
  assert.doesNotMatch(gradeEmail, /request\.text\(\)/);

  const isoExport = readFileSync(
    new URL("../src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(isoExport, /readJsonBodyLimited\(request, 600_000\)/);
  assert.match(isoExport, /RequestBodyTooLargeError/);
  assert.match(isoExport, /InvalidRequestBodyError/);
  assert.match(isoExport, /status: 413/);
  assert.doesNotMatch(isoExport, /request\.json\(\)/);
});

test("no API route reads a request body without a byte limit", () => {
  const root = new URL("../src/app/api/", import.meta.url);
  const unbounded = readdirSync(root, { recursive: true })
    .filter(name => String(name).endsWith("route.ts"))
    .filter(name => /\b(request|req)\.(json|text|formData|arrayBuffer|blob)\(\)/
      .test(readFileSync(new URL(String(name).replaceAll("\\", "/"), root), "utf8")));
  assert.deepEqual(unbounded, []);
});
