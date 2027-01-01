import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const workflowDir = path.join(root, ".github/workflows");
const files = fs.readdirSync(workflowDir).filter(name => /\.ya?ml$/i.test(name));

const read = name => fs.readFileSync(path.join(workflowDir, name), "utf8");

test("every SAGA workflow has explicit least-privilege token permissions", () => {
  assert.ok(files.length >= 9);
  for (const name of files) {
    const source = read(name);
    assert.match(source, /^permissions:\s*$/m, name + " must declare token permissions");
    const permissions = source.match(/^permissions:\s*\n((?:^[ \t]+[^\n]*\n?)+)/m)?.[1] ?? "";
    assert.ok(permissions.trim().length > 0, name + " permissions must not be empty");
    assert.doesNotMatch(permissions, /^\s*write-all\s*$/m, name + " must not grant write-all");
  }
});

test("all SAGA workflow actions are pinned to immutable commit SHAs", () => {
  for (const name of files) {
    const refs = [...read(name).matchAll(/^\s*-\s*uses:\s*([^\s#]+)/gm)].map(match => match[1]);
    for (const ref of refs) {
      assert.match(ref, /@(?:[a-f0-9]{40})$/i, name + " contains mutable action ref " + ref);
    }
  }
});

test("SAGA never runs untrusted pull_request_target workflows", () => {
  for (const name of files) {
    assert.doesNotMatch(read(name), /^\s*pull_request_target:\s*$/m, name);
  }
});

test("only the dedicated branch-scoped lockfile remediation workflow receives contents write", () => {
  const writers = files.filter(name => /^\s{2}contents:\s*write\s*$/m.test(read(name)));
  assert.deepEqual(writers, ["security-remediation-validation.yml"]);
  const source = read("security-remediation-validation.yml");
  assert.match(source, /branches:\s*\n\s*- security\/dec-2026-hardening/);
  assert.match(source, /github\.ref == 'refs\/heads\/security\/dec-2026-hardening'/);
  assert.match(source, /git push origin HEAD:security\/dec-2026-hardening/);
});
