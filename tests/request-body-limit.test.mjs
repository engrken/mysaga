import test from "node:test";
import assert from "node:assert/strict";
import {
  InvalidRequestBodyError,
  readJsonBodyLimited,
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
