# SAGA Portal Development Log

## 2026-12-15 — One-time FCU Google Drive audit runner (PRE-WORK PLAN)

**Milestone:** Cycle 1 / P0 — enable an authorized FCU administrator to run the bounded Google Drive read-only ACL audit from the production SAGA UI, without requiring a local workstation.  
**Branch:** `ops/fcu-drive-audit-runner-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`  
**Production version before this release:** `0.51.0-beta.1`  
**Authorization:** Owner approved proceeding with a production release only if validation and safety gates pass. Do not deploy if any gate fails.

### Planned scope

1. Reuse the existing pooled application Prisma client and the existing FCU school-admin/platform tenant-manager authentication model.
2. Add a password-confirmed, same-origin, rate-limited POST endpoint fixed to `school_fcu`; do not accept tenant IDs or scan limits from the client.
3. Extract the existing permission-audit implementation into a reusable server-side module. Preserve a PostgreSQL `READ ONLY` transaction and Drive API GET-only permission inspection. Any OAuth refresh token exchange is in-memory only and is never persisted.
4. Adapt optional permission-ledger inspection so it works against production's current schema without a generated Prisma model or schema migration. Check table/column existence before issuing ledger SQL and keep that SQL in the read-only transaction.
5. Enforce short request/transaction/API timeouts and conservative concurrency/file/page limits suitable for a Vercel Hobby function. Return only aggregate counts and issue codes. Never send file IDs, names, emails, user IDs, Google subjects, permission IDs, ACL objects, provider error details, or the raw audit report to the browser.
6. Add a mobile-friendly page for an authorized FCU administrator to confirm intent and enter their current password; do not persist the password or audit report.
7. Add regression tests covering auth gate, fixed tenant/scope, no mutation, summary redaction, timeouts and output contract.
8. Update `ROADMAP.md`, append the post-work record here, and synchronize the package/lock/release manifest version using the existing release bump scheme.

### Target files

- `src/lib/google-drive-audit-core.ts` (new reusable audit core)
- `src/lib/google-drive-audit-summary.ts` (new aggregate-only serializer)
- `src/app/api/tenant-management/google-drive-audit/route.ts` (new protected POST API)
- `src/app/manage/google-drive-audit/page.tsx` (new protected page)
- `src/components/GoogleDriveAuditRunner.tsx` (new mobile-friendly UI)
- `scripts/audit-google-drive-permissions.mjs` (retain CLI behavior, delegate to shared core)
- `tests/google-drive-audit-runner.test.cjs` (new security/regression tests)
- `package.json`, `package-lock.json`, `src/data/releases.json`
- `ROADMAP.md`
- `docs/DEV_LOG.md`

### Acceptance checklist

- [ ] Only a current, active TEACHER session with FCU school-admin rights or platform tenant-manager rights can access the page/API.
- [ ] POST requires same-origin, JSON, current password and explicit confirmation; rate limiting is enabled.
- [ ] School ID is fixed server-side to `school_fcu`; scan cap is fixed server-side.
- [ ] The first statement of the inventory transaction is PostgreSQL `SET TRANSACTION READ ONLY`.
- [ ] Drive permission inspection uses GET only; OAuth token refresh remains memory-only.
- [ ] Optional permission-ledger inspection uses guarded raw SQL only after schema detection; no Prisma schema dependency or migration.
- [ ] API response includes aggregate inventory/finding/issue counts only and is `no-store`; no raw file/identity/permission detail is sent to the browser or stored.
- [ ] Timeouts and limits bound function, database and provider calls.
- [ ] Tests cover unauthorized/invalid requests and prove the response serializer omits raw report arrays.
- [ ] GitHub Actions: Prisma validation, TypeScript, lint, full build and security/secret checks pass.
- [ ] No Neon branch, migration, seed, production SQL mutation, Vercel Preview deployment, Drive ACL mutation/revocation or merge occurs before all release gates pass.
- [ ] Footer version and release manifest are consistent; deployment build ID remains the normal Vercel commit SHA prefix.
- [ ] Production deployment, if and only if all gates pass, is one mainline release and is verified READY.

### Current known data baseline

The earlier FCU production preflight was database-reference-only: six class activity attachment rows, six distinct Drive file IDs, one teacher owner with a Drive connection, and two legacy class-material URLs without a supported file ID. No LMS or student submission Drive attachment rows were present in that preflight. The production Drive permission ledger table was not present. These are **not** findings about the live Google Drive ACLs.

---

