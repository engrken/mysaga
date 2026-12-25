const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("SAGA account-wide revocation uses a database session version and preserves legacy version-one sessions", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261225000100_user_session_version/migration.sql");
  const auth = read("src/lib/auth.ts");
  assert.match(schema, /sessionVersion\s+Int\s+@default\(1\)/);
  assert.match(migration, /ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 1/);
  assert.match(auth, /sessionVersion: account\.sessionVersion/);
  assert.match(auth, /typeof payload\.sessionVersion === "number" \? payload\.sessionVersion : 1/);
  assert.match(auth, /tokenSessionVersion !== user\.sessionVersion/);
});

test("account-wide session revocation is authenticated, same-origin, throttled and self-scoped", () => {
  const route = read("src/app/api/profile/sessions/revoke-all/route.ts");
  assert.match(route, /origin !== new URL\(request\.url\)\.origin/);
  assert.match(route, /const user = await getSession\(\)/);
  assert.match(route, /user\.isDemo/);
  assert.match(route, /checkAuthThrottle/);
  assert.match(route, /where: \{ id: user\.id, schoolId: user\.schoolId, disabledAt: null \}/);
  assert.match(route, /sessionVersion: \{ increment: 1 \}/);
  assert.match(route, /prisma\.\$transaction\(async tx/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.match(route, /action: "revoked all active account sessions"/);
  assert.match(route, /entity: "user-session"/);
  assert.match(route, /await clearSession\(\)/);
});

test("the shared account menu exposes a sign-out-all-devices action and follows the normal logout path", () => {
  const menu = read("src/components/AccountMenu.tsx");
  assert.match(menu, /api\/profile\/sessions\/revoke-all/);
  assert.match(menu, /Sign out all devices/);
  assert.match(menu, /await onLogout\(\)/);
});
