import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const containerId = process.env.POSTGRES_CONTAINER_ID ?? "";
if (process.env.CI !== "true" || process.env.SAGA_SESSION_VERSION_TEST_ENABLED !== "1") {
  throw new Error("Refusing to run: this test is restricted to its explicitly enabled CI workflow.");
}
if (!/^[a-f0-9]{12,64}$/i.test(containerId)) {
  throw new Error("Refusing to run: POSTGRES_CONTAINER_ID must be the isolated PostgreSQL service container ID.");
}

const migration = await readFile(
  new URL("../prisma/migrations/20261225000100_user_session_version/migration.sql", import.meta.url),
  "utf8"
);

const sql = `
BEGIN;
DROP TABLE IF EXISTS public."User";
CREATE TABLE public."User" (
  "id" TEXT PRIMARY KEY,
  "email" TEXT NOT NULL
);
INSERT INTO public."User" ("id", "email")
VALUES ('legacy-a', 'legacy-a@example.invalid'), ('legacy-b', 'legacy-b@example.invalid');

${migration}

DO $session_version_migration$
BEGIN
  IF (SELECT COUNT(*) FROM public."User" WHERE "sessionVersion" = 1) <> 2 THEN
    RAISE EXCEPTION 'Existing user rows were not backfilled to sessionVersion 1';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'User'
      AND column_name = 'sessionVersion'
      AND data_type = 'integer'
      AND is_nullable = 'NO'
      AND column_default = '1'
  ) THEN
    RAISE EXCEPTION 'sessionVersion must be INTEGER NOT NULL DEFAULT 1';
  END IF;
END
$session_version_migration$;

INSERT INTO public."User" ("id", "email")
VALUES ('new-user', 'new-user@example.invalid');

DO $session_version_default$
BEGIN
  IF (SELECT "sessionVersion" FROM public."User" WHERE "id" = 'new-user') <> 1 THEN
    RAISE EXCEPTION 'New user rows did not receive the default sessionVersion 1';
  END IF;
END
$session_version_default$;

UPDATE public."User"
SET "sessionVersion" = "sessionVersion" + 1
WHERE "id" = 'legacy-a';

DO $session_version_increment$
BEGIN
  IF (SELECT "sessionVersion" FROM public."User" WHERE "id" = 'legacy-a') <> 2 THEN
    RAISE EXCEPTION 'Session version increment did not persist';
  END IF;
  IF (SELECT "sessionVersion" FROM public."User" WHERE "id" = 'legacy-b') <> 1 THEN
    RAISE EXCEPTION 'Session version increment affected another account';
  END IF;
END
$session_version_increment$;

DROP TABLE public."User";
COMMIT;
SELECT 'PASS';
`;

const result = spawnSync(
  "docker",
  [
    "exec", "-i", containerId,
    "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
    "-U", "saga_ci", "-d", "saga_security_ci"
  ],
  { input: sql, encoding: "utf8", timeout: 30_000 }
);

if (result.error) throw result.error;
assert.equal(
  result.status,
  0,
  `Isolated PostgreSQL migration validation failed.\n${result.stderr || result.stdout}`
);
assert.equal(result.stdout.trim(), "PASS", "PostgreSQL validation did not emit its PASS marker.");
console.log("PASS: account session-version migration preserves legacy rows and defaults new users to version 1.");
