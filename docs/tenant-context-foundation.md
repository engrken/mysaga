# SAGA — transaction-scoped school context foundation

**Status:** source-level foundation with disposable-PostgreSQL CI coverage. No existing application route has been migrated and no Production database configuration has changed.

## Implemented building block

- `withSchoolContextTransaction(schoolId, operation)` starts one interactive Prisma transaction.
- It sets `app.current_school_id` with PostgreSQL `set_config(..., true)`, using bound parameters and a fixed allowlist of setting names.
- It reads the setting back before calling application code.
- The callback receives the transaction client. All tenant queries in that operation must use this supplied client, not the root `prisma` singleton.
- The context is transaction-local, so PostgreSQL clears it automatically after commit or rollback when the pooled connection is reused.

## CI proof

The integration test runs only in the existing GitHub Actions PostgreSQL 16 service and refuses remote database hosts. It creates a temporary synthetic table, forces RLS on that table, and uses a disposable `NOLOGIN` test role with only SELECT/INSERT on the fixture. It verifies two-school read isolation, same-school insert success, cross-school insert denial, missing-context denial, one-connection pool reuse, and context cleanup after commit/rollback.

## Security boundary

This helper is **not yet a data-isolation boundary**. SAGA Production still has no RLS policies from this work, and no application call sites have been switched. A transaction-local setting by itself does not filter Prisma queries or raw SQL. The helper becomes an enforcement mechanism only when reviewed RLS policies are installed and the entire operation uses the supplied transaction client.

The school ID must be resolved from the authenticated server-side principal and verified membership. Do not pass an untrusted client-supplied school ID directly. Do not route global administrator, authentication, identity recovery, scheduled jobs, system health, or data-migration workflows through this tenant callback until each path has an explicit ownership classification.

## Deliberately excluded

No Neon endpoint, compute, branch, or SQL resource was accessed. No schema migration, database role/grant change, RLS migration, Production data access, environment change, Preview, or Production deployment was performed. SAGA's Neon CU usage remains untouched.
