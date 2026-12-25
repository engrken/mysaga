# Account Session-Version Migration Validation

This validation is deliberately isolated from SAGA application databases.

## Scope

The manually dispatched GitHub Actions workflow starts an ephemeral PostgreSQL 16 service and creates a minimal legacy `User` table. It applies the exact SQL in `prisma/migrations/20261225000100_user_session_version/migration.sql` and verifies:

- Existing rows are backfilled to `sessionVersion = 1`.
- The column is an integer, `NOT NULL`, with default `1`.
- Rows inserted after the migration receive version `1` without supplying the field.
- Incrementing one account's version does not change another account's version.

The script only accepts the Docker container ID provided by this workflow's PostgreSQL service. It refuses to run outside CI or without the explicit test-enable flag. It does not accept a database URL and cannot target a configured application database.

## Execution policy

- The workflow uses `workflow_dispatch` only and grants `contents: read`.
- It is intentionally excluded from the default build and test chains.
- Do not run it automatically as part of commits, pushes, or pull requests.
- A successful run validates the migration SQL against PostgreSQL; it does not apply the migration to SAGA, validate Prisma deployment ordering, or authorize Production rollout.
- The application migration remains unapplied until separately reviewed and released through the normal database migration procedure.

After the workflow is present on the repository's default branch, a maintainer can start it from **Actions → Account session migration validation → Run workflow**.
