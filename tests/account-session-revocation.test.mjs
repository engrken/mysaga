import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("browser JWTs include and enforce the persisted account session generation", () => {
  const auth = read("src/lib/auth.ts");
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261228000100_account_session_revocation/migration.sql");
  assert.match(schema, /sessionVersion\s+Int\s+@default\(0\)/);
  assert.match(auth, /sessionVersion: user\.sessionVersion/);
  assert.match(auth, /candidate\.sessionVersion !== tokenSessionVersion/);
  assert.match(migration, /ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0/);
});

test("all browser session issuers include the stored generation", () => {
  const cases = [
    ["src/app/api/auth/login/route.ts", /await createSession\(user, manager\)/],
    ["src/app/api/auth/register/route.ts", /sessionVersion: true/],
    ["src/app/api/auth/demo/route.ts", /sessionVersion: true/],
    ["src/app/api/auth/class-invitation/join/route.ts", /sessionVersion: user\.sessionVersion/],
    ["src/lib/google-auth.ts", /sessionVersion: completed\.user\.sessionVersion/],
    ["src/lib/google-auth.ts", /sessionVersion: user\.sessionVersion/]
  ];
  for (const [file, pattern] of cases) assert.match(read(file), pattern, file);
});

test("account revocation is bounded, same-origin, password-confirmed and tenant scoped", () => {
  const route = read("src/app/api/profile/sessions/revoke/route.ts");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal/);
  assert.match(route, /bcrypt\.compare/);
  assert.match(route, /sessionVersion: \{ increment: 1 \}/);
  assert.match(route, /transaction\.auditEvent\.create/);
  assert.match(route, /await clearSession\(\)/);
  assert.doesNotMatch(route, /prisma\.user\.(update|updateMany)/);
});
