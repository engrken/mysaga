# Row-level security rehearsal

Not a migration. Nothing here runs during a build or deploy. Do not apply it to Production.

On a disposable local PostgreSQL database that has the schema:

    psql -v ON_ERROR_STOP=1 -d <local-db> -f scripts/rls/tenant-school-policies.sql
    psql -v ON_ERROR_STOP=1 -d <local-db> -f scripts/rls/verify-tenant-policies.sql

Checked on stand-in tables only (same names, `schoolId` column), because the checked-in migrations do not build this schema from empty. Covers 20 of 58 models.

## Open before any Production rollout

- The application must set the school on every query, including sign-in, public pages,
  cron jobs and platform administration. Anything that does not will see no rows.
- The runtime database role must not own the tables or have BYPASSRLS.
- A custom setting does not protect against SQL injection or a stolen credential.
- Tables without a school column have no policy yet.
