import test from "node:test";
import assert from "node:assert/strict";
import { isCrossOriginMutation } from "../src/lib/request-origin.ts";

const url = "https://my.sagaportal.online/api/teacher/scores";

test("allows same-origin browser mutations", () => {
  const request = new Request(url, {
    method: "POST",
    headers: { origin: "https://my.sagaportal.online", "sec-fetch-site": "same-origin" },
  });
  assert.equal(isCrossOriginMutation(request), false);
});

test("rejects a same-site sibling-subdomain mutation", () => {
  const request = new Request(url, {
    method: "POST",
    headers: { origin: "https://untrusted.sagaportal.online", "sec-fetch-site": "same-site" },
  });
  assert.equal(isCrossOriginMutation(request), true);
});

test("rejects cross-site and same-site Fetch Metadata when Origin is absent", () => {
  for (const site of ["cross-site", "same-site"]) {
    const request = new Request(url, { method: "POST", headers: { "sec-fetch-site": site } });
    assert.equal(isCrossOriginMutation(request), true);
  }
});

test("allows non-browser service calls without browser metadata and ignores safe methods", () => {
  assert.equal(isCrossOriginMutation(new Request(url, { method: "POST" })), false);
  assert.equal(isCrossOriginMutation(new Request(url, {
    method: "GET", headers: { origin: "https://untrusted.sagaportal.online" },
  })), false);
});
