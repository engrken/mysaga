import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("sessions carry the account session version and reject stale ones", async () => {
  const auth = await read("src/lib/auth.ts");
  assert.match(auth, /sessionVersion: user\.sessionVersion/);
  assert.match(auth, /payload\.sessionVersion \?\? 0/);
  assert.match(auth, /candidate\.sessionVersion !== sessionVersion\) return null/);
});

test("password changes, resets and sign-out-everywhere retire old sessions", async () => {
  for (const path of ["profile/password", "auth/reset-password", "profile/sessions/revoke"]) {
    assert.match(await read(`src/app/api/${path}/route.ts`), /sessionVersion: \{ increment: 1 \}/, path);
  }
  const revoke = await read("src/app/api/profile/sessions/revoke/route.ts");
  assert.match(revoke, /isCrossOriginMutation\(request\)/);
  assert.match(revoke, /user\.isDemo/);
});
