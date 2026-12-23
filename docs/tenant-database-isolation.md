# SAGA Portal — tenant database-isolation preflight

**Status:** preflight tooling only; no RLS policy, schema, role, grant, or production database change is included.

## Why this is a staged project

The SAGA Prisma schema has direct `schoolId` ownership on 19 models. Other records inherit ownership through relations such as class/subject, user, submission, or parent records. A policy that assumes every school-owned row has a `schoolId` column would therefore be incomplete.

The runtime Prisma client in `src/lib/prisma.ts` uses the PostgreSQL adapter and the runtime `DATABASE_URL` (or `MAIN_POSTGRES_PRISMA_URL`) credential. Prisma CLI migrations use a separate connection selected by `prisma.config.ts`. Keep the migration credential out of application runtime and out of this audit command.

The prior read-only database review found no RLS-enabled application tables or policies. It also found that `saga_runtime` has broad application-table privileges, although it is not a superuser, does not have `BYPASSRLS`, and is not a member of elevated roles. Refresh the catalog report before planning privilege changes.

## Read-only posture command

Set `DATABASE_URL` to the restricted runtime credential, then run:

```sh
npm run audit:tenant-db:readonly
```

The command refuses to run without an explicit `--confirm-read-only` argument (already included in the npm script). It starts one interactive transaction, makes `SET TRANSACTION READ ONLY` its first SQL statement, verifies PostgreSQL reports `transaction_read_only = on`, and only then reads PostgreSQL catalog views. It does not run migrations, DDL, DML, grants, revokes, or policy changes.

The report includes the connected role's flags and direct memberships, effective table privileges, table ownership, direct tenant-key columns, RLS/forced-RLS flags, policy definitions, and sequence privileges. Store the output as a restricted operational artifact; it reveals database structure and role names.

## Classification rules

- A table with a direct `schoolId` column is a direct tenant-key candidate.
- A table without `schoolId` is **not** assumed to be global. Its ownership must be traced through foreign-key and application relationships.
- School registry, account identity, authentication challenges, global operations, tenant billing, and scheduled/background work require explicit classification.
- Raw SQL, nested relation writes, Prisma transactions, and asynchronous workers must be included in the access-path inventory. A query-level ORM filter alone is not a database security boundary.

## Required RLS rollout sequence

1. Inventory all public tables, relationships, sequences, functions, and effective runtime privileges with the read-only command.
2. Produce an authoritative model-to-tenant map: direct school-owned, parent-inherited, global platform, authentication/identity, and operational/system data. Include every raw-SQL statement and scheduled job.
3. Add a transaction-scoped tenant context API. Set `app.current_school_id` with parameterized `set_config(..., true)` inside the same interactive PostgreSQL transaction as the tenant queries. Never use session-level state with a pooled connection.
4. Route tenant work through that transaction boundary. Explicitly separate global tenant administration, identity recovery, system health, and background work; do not silently infer a tenant from a caller-supplied identifier.
5. Add CI tests using two synthetic schools and the real restricted runtime role. Verify that missing context denies access, reads and writes cannot cross schools, nested writes and raw SQL remain isolated, and pooled connections do not retain context after commit/rollback.
6. Enable RLS in additive, table-by-table migrations only after the corresponding code paths are transaction-scoped and regression-tested. Validate policies for both `USING` and `WITH CHECK`; review whether table ownership requires `FORCE ROW LEVEL SECURITY`.
7. Narrow runtime grants only after all migrations, jobs, health checks, and global workflows are mapped. Keep schema ownership and migration credentials separate from runtime identities.

## Explicit non-goals for this preflight

- Do not enable RLS automatically.
- Do not set `FORCE ROW LEVEL SECURITY`.
- Do not change PostgreSQL roles, grants, ownership, passwords, or connection strings.
- Do not alter production rows, run migrations, create preview deployments, or use production data for tenant-isolation tests.

The next implementation slice is the transaction-scoped tenant context and synthetic two-school CI harness, not a blanket database migration.
