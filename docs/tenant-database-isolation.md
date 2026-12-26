# SAGA Portal — tenant database-isolation preflight

**Status:** read-only preflight tooling plus the merged transaction-scoped school-context source foundation. No RLS policy, runtime role/grant reduction, or Production database change is included.

## Why this is a staged project

The current SAGA Prisma schema has direct `schoolId` ownership on 20 models. Other records inherit ownership through relations such as class/subject, user, submission, or parent records. A policy that assumes every school-owned row has a `schoolId` column would therefore be incomplete.

The application runtime uses the PostgreSQL adapter. This audit CLI deliberately requires `DATABASE_URL` only and has no fallback to `MAIN_POSTGRES_PRISMA_URL` or migration credentials. Prisma CLI migrations use a separate connection selected by `prisma.config.ts`; never point this audit at a migration/owner connection.

The catalog audit added here has **not** been run against Production. Its current posture, runtime grants, RLS state, memberships, and table ownership must be confirmed later using an authorized restricted runtime credential and available database capacity. No current-production posture is inferred from an old report.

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

1. Run the read-only catalog audit only when an authorized restricted runtime credential and adequate database capacity are available. Confirm actual role flags, effective grants, owners, policies, RLS state, and sequences; retain the report securely.
2. Complete the static model-to-tenant map and reconcile it against every API route, Server Action, page-local action, callback, raw SQL statement, nested write, cron job, and platform/tenant-manager capability.
3. Use the merged transaction-scoped context foundation (`app.current_school_id`, set with parameterized `set_config(..., true)`) on every protected path. It must be the same interactive transaction and connection as the protected queries; never use session-level state with a pooled connection.
4. Finish the remaining public-registration and pre-session identity flows, parent/child ownership chains, Drive/object-storage ownership, and explicit cross-school/platform/worker exceptions. Preserve owner-managed Google Drive permissions.
5. Expand disposable PostgreSQL tests with two synthetic schools and restricted roles. Cover missing context, cross-school reads/writes, every multi-parent mismatch, nested writes, raw SQL, rollback, pooled-connection reuse, public registration, workers, and revocation.
6. Only then design and enable additive, table-by-table RLS policies. Validate both `USING` and `WITH CHECK`; evaluate `FORCE ROW LEVEL SECURITY` separately for table owners and keep migration ownership separate from runtime roles.
7. Reduce runtime grants only after all application paths, migrations, workers, health checks, and platform workflows are mapped and tested.

A companion schema-derived model/relationship matrix is maintained in [the tenant ownership inventory](tenant-database-ownership-inventory.md). It identifies all direct-key models, relation-inherited models, root/auth/system models, and scalar identifiers that need application-path review.

## Explicit non-goals for this preflight

- Do not enable RLS automatically.
- Do not set `FORCE ROW LEVEL SECURITY`.
- Do not change PostgreSQL roles, grants, ownership, passwords, or connection strings.
- Do not alter production rows, run migrations, create preview deployments, or use production data for tenant-isolation tests.

The transaction-context helper and initial synthetic RLS tests are now merged, but only selected application paths use them. The next slice is complete access-path coverage and restricted-role testing—not a blanket database migration.
