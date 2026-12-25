import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("JWTs carry and enforce the current account session generation", () => {
  const auth = read("src/lib/auth.ts");
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261225000200_account_session_revocation/migration.sql");

  assert.match(schema, /sessionVersion\s+Int\s+@default\(0\)/);
  assert.match(auth, /sessionVersion: user\.sessionVersion/);
  assert.match(auth, /sessionVersion: number/);
  assert.match(auth, /candidate\.sessionVersion !== tokenSessionVersion/);
  assert.match(migration, /ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0/);
});

test("every account-session issuing flow supplies the persisted session generation", () => {
  const register = read("src/app/api/auth/register/route.ts");
  const demo = read("src/app/api/auth/demo/route.ts");
  const invitation = read("src/app/api/auth/class-invitation/join/route.ts");
  const tenantContext = read("src/lib/tenant-context.ts");
  const google = read("src/lib/google-auth.ts");

  assert.match(register, /emailVerifiedAt: true, sessionVersion: true/);
  assert.match(demo, /emailIdentityChangedAt: true, sessionVersion: true/);
  assert.match(invitation, /sessionVersion: true/);
  assert.match(tenantContext, /sessionVersion: true/);
  assert.match(google, /sessionVersion: completed\.user\.sessionVersion/);
  assert.match(google, /sessionVersion: user\.sessionVersion/);
});

test("revocation is bounded, same-origin, password-confirmed and school-principal scoped", () => {
  const route = read("src/app/api/profile/sessions/revoke/route.ts");

  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/);
  assert.match(route, /bcrypt\.compare\(parsed\.data\.currentPassword, account\.passwordHash\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal/);
  assert.match(route, /passwordHash: account\.passwordHash/);
  assert.match(route, /sessionVersion: account\.sessionVersion/);
  assert.match(route, /sessionVersion: \{ increment: 1 \}/);
  assert.match(route, /transaction\.auditEvent\.create/);
  assert.match(route, /await clearSession\(\)/);
  assert.doesNotMatch(route, /prisma\.user\.(update|updateMany)/);
});


test("Engineering HQ delegated grants are tenant-scoped and revoked with the account session generation", () => {
  const route = read("src/app/api/teacher/hq-schedule/route.ts");

  assert.match(route, /sessionVersion:\s*identity\.sessionVersion/);
  assert.match(route, /sessionVersion:\s*teacher\.sessionVersion/);
  assert.match(route, /teacher\.passwordChangedAt !== undefined/);
  assert.match(route, /teacher\.emailIdentityChangedAt !== undefined/);
  assert.match(route, /disabledAt: null/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /withGrantTransaction/);
  assert.match(route, /readRequestBodyBytesLimited\(request, 175000\)/);
  assert.match(route, /readRequestBodyBytesLimited\(request, 4096\)/);
  assert.match(route, /contentType !== "application\/json"/);
  assert.doesNotMatch(route, /prisma\./);
});

test("account menu clearly warns and confirms before signing out every device", () => {
  const menu = read("src/components/AccountMenu.tsx");
  assert.match(menu, /Sign out all devices/);
  assert.match(menu, /!isDemo && <>/);
  assert.match(read("src/components/Portal.tsx"), /isDemo=\{user\.isDemo\}/);
  assert.match(menu, /currentPassword/);
  assert.match(menu, /including this one/);
  assert.match(menu, /setRevokeOpen\(false\);\s*setRevokePassword\(""/);
  assert.match(menu, /if \(event.key === "Escape"\)[\s\S]*?setRevokePassword\(""/);
  assert.match(menu, /if \(!rootRef.current\?\.contains\(event.target as Node\)\) \{[\s\S]*?setRevokePassword\(""/);
  assert.match(menu, /\/api\/profile\/sessions\/revoke/);
  assert.match(menu, /window\.location\.assign\("\/login"\)/);
});
