import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("SAGA Node runtime and Vercel function region remain aligned with the primary data region", () => {
  const pkg = JSON.parse(read("package.json"));
  const config = JSON.parse(read("vercel.json"));
  assert.equal(pkg.engines?.node, "24.x");
  assert.equal(pkg.dependencies?.next, "16.5.3");
  assert.deepEqual(config.regions, ["sin1"]);
  assert.equal(config.git?.deploymentEnabled?.["**"], false);
  assert.equal(config.git?.deploymentEnabled?.main, false);
});

test("server-only R2 credentials are never exposed through public environment names", () => {
  const sample = read(".env.example");
  for (const name of ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"]) {
    assert.match(sample, new RegExp("^" + name + "=", "m"), "Missing documented server-side variable " + name);
    assert.doesNotMatch(sample, new RegExp("^NEXT_PUBLIC_" + name + "=", "m"));
  }
});
