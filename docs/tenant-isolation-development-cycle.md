# SAGA tenant-isolation development cycle

**Status:** foundation planning and source-only engineering; no Production database access  
**Repository:** `engrken/mysaga`  
**Development branch:** `feature/saga-tenant-isolation-foundation-20261225`  
**Scope:** SAGA Portal only  
**Separate assessment:** PR #356 — guarded read-only Production database posture audit

## Purpose

Build the application and test foundation needed for reliable school-level tenant isolation. This cycle is distinct from the Production posture audit. Engineering work must proceed using GitHub source, local/static validation, and disposable or synthetic PostgreSQL fixtures only. SAGA's Neon CU usage is at its 100% limit; do not connect to, query, migrate, branch, or otherwise consume Neon resources.

## Scope boundary

### Included in this development cycle

1. Maintain a schema-derived ownership inventory for all Prisma models, including direct school keys, inherited ownership, multi-parent relationships, scalar-only identifiers, and control-plane/auth/system records.
2. Map tenant-sensitive application access paths: Prisma reads/writes, raw SQL, nested writes, route handlers, server actions, cron/maintenance tasks, outbox workers, notifications, file/Drive operations, and privileged tenant-management operations.
3. Define the trusted school identity source and a fail-closed transaction-scoped context API.
4. Implement context setup and transaction-client propagation only after identity provenance, transaction boundaries, and privileged paths are fully mapped.
5. Add synthetic two-school tests for reads, writes, nested writes, multi-parent mismatch, raw SQL, rollback, missing context, and pooled-connection reuse.
6. Prepare an RLS policy design only after application coverage and synthetic isolation tests demonstrate that every relevant path is compatible.

### Explicitly excluded

- Production posture inspection, role/membership/ownership/privilege inventory from live PostgreSQL catalogs, and any Neon connection. These belong to the separate PR #356 audit workstream.
- RLS activation, `FORCE ROW LEVEL SECURITY`, role/grant/ownership changes, DDL/DML, schema migrations, data repair, and production environment changes.
- Production or Preview deployments, Vercel changes, GitHub Actions manual dispatch/reruns, or paid services.
- CLEAR repository work.
- Treating a caller-supplied school ID, URL parameter, header, or unverified token claim as trusted tenant context.

## Existing foundation

- PR #354 added 19 school-scoped relationship constraints. This is useful referential-integrity protection, not complete tenant isolation.
- The Prisma schema inventory contains 58 models: 19 direct `schoolId` models, 36 relation-inherited models, and three root/auth/system models requiring explicit classification.
- Multiple-parent paths must agree on the same school. A child must not be considered isolated merely because one parent path is school-scoped.
- Scalar identifiers and opaque file/object keys are not relationships. Their owning records must be resolved from trusted database rows.
- The source inventory is maintained in [tenant-database-ownership-inventory.md](./tenant-database-ownership-inventory.md).

## Proposed architecture — design target, not yet implemented

- Resolve the school identity from a verified server-side principal/session and revalidate its account/school status as required by the existing authentication design.
- Expose a narrowly typed transaction wrapper that accepts the verified school identity and a callback.
- Within the interactive PostgreSQL transaction, set `app.current_school_id` transaction-locally (equivalent to `set_config('app.current_school_id', schoolId, true)`) before any tenant-protected query.
- Pass only the transaction-scoped Prisma client to protected data-access functions. Do not fall back to the global Prisma client inside the protected callback.
- Treat the setting as context propagation, not authentication. Application code must not let a caller choose the tenant identity.
- Explicitly design separate, auditable paths for platform/global administration, school control-plane actions, authentication, health checks, and background jobs. Do not grant ordinary requests a bypass.
- Do not introduce session-level settings, connection-global mutable state, or assumptions that pooled connections remain pinned outside the transaction.

## Development phases and exit criteria

### Phase 0 — source inventory and trust boundaries
- Confirm the current main/base commit and schema model count.
- Trace auth/session creation and the exact trusted source of `schoolId`.
- Inventory all tenant-owned model access paths, raw SQL, nested writes, background jobs, global-admin paths, and cross-tenant operations.
- Mark each path as tenant-bound, control-plane, authentication/system, or explicitly privileged.
- Exit: every relevant model and access path has an owner, trusted tenant-resolution path, and classification; unresolved paths are listed as blockers.

### Phase 1 — transaction-context API
- Design typed API and transaction options against the repository's actual Prisma adapter/version.
- Define behavior for missing/invalid tenant identity, nested transactions, retries, timeouts, and errors.
- Prevent global Prisma access inside protected transaction callbacks by convention, tests, and targeted lint/source checks where practical.
- Exit: helper contract and threat model reviewed; no RLS is enabled.

### Phase 2 — application propagation
- Migrate bounded, representative data-access paths in small groups.
- Keep tenant identity derived server-side; compare route-level authorization with database-context identity.
- Handle cross-school/global operations only through explicit reviewed entry points.
- Exit: all tenant-sensitive paths in scope use the transaction client or have a documented exception with compensating authorization.

### Phase 3 — synthetic isolation validation
- Use disposable PostgreSQL only; no Neon.
- Test two or more synthetic schools and distinct teacher/student principals.
- Cover direct and inherited rows, multi-parent mismatch, nested writes, raw SQL, missing context, transaction rollback, connection-pool reuse, and privileged jobs/admin paths.
- Exit: cross-school reads/writes fail closed, valid same-school operations succeed, and context never leaks between reused connections.

### Phase 4 — RLS design proposal
- Produce table-by-table `USING` and `WITH CHECK` policy drafts, including relation-inherited ownership expressions and explicit system/control-plane treatment.
- Analyze table-owner bypass, `BYPASSRLS`, superuser, `FORCE ROW LEVEL SECURITY`, sequences, views, and security-definer functions.
- Exit: reviewed policy proposal and rollout/rollback plan. Applying policies requires a separate explicit authorization and an available database budget.

## Separate audit workstream

PR #356 remains the separate Production posture-audit proposal. It provides guarded read-only catalog tooling and must not be merged into, treated as validation of, or used to trigger this development cycle. No Production audit will be run while the SAGA CU limit is exhausted. The audit may be resumed only when the owner authorizes it and database capacity is available.

## Operating guardrails

- GitHub source work only unless separately authorized.
- No Neon access, including read-only queries, because the CU limit is at 100%.
- No migration, DDL/DML, RLS, grants, role changes, or production data changes.
- Do not trigger or rerun GitHub Actions automatically; conserve workflow runs and use only explicitly approved validation.
- No Preview/Production deployment, Vercel change, paid resource, or new service.
- Keep work on this development branch; do not merge or deploy without explicit review and authorization.

## Current next action

Complete Phase 0 against current `main`: trace authentication/session provenance, enumerate route and service access paths, classify background/privileged paths, and reconcile every unresolved relationship before implementing tenant context.


## Phase 0 source findings — first pass (25 December 2026)

### Identity and database entry points inspected

- `src/lib/auth.ts`: `getSession()` verifies the signed `fcu_portal_session` JWT, then reloads the user from Prisma and rejects the session if the subject, role, or JWT `schoolId` no longer matches the database row. It also checks disabled status, school activation/subscription, email verification, password-change time, and email-identity-change time. The returned `sessionUser.schoolId` is therefore the best current application-level tenant identity candidate because it is database-revalidated; the raw cookie claim alone is not sufficient.
- `src/lib/prisma.ts`: exports one shared Prisma client backed by `PrismaPg`. Transaction context must be transaction-local on the same interactive transaction connection; do not mutate a global/session-level connection setting.
- `src/proxy.ts`: centralizes cross-origin mutation rejection and demo-token write denial, while route handlers remain responsible for authentication, role, and school ownership. It is not a substitute for tenant context or row-level authorization.
- `src/app/api/auth/login/route.ts`: login accepts a school selector for account lookup, but the authenticated session is created from the resolved database user. The submitted selector is not a trusted post-login tenant identity.
- `src/app/api/tenant-management/schools/route.ts`: tenant-manager operations intentionally enumerate and aggregate across schools. This is a privileged control-plane path, not an ordinary school-scoped request. It must be explicitly separated from tenant transaction wrappers and audited for least privilege; do not silently force it into one-school context.

### Initial architecture implications

1. The transaction wrapper should accept a server-derived authenticated principal (or a narrowly typed immutable `schoolId` produced by a trusted auth helper), not a request body, query parameter, URL slug, arbitrary header, or unverified JWT claim.
2. `getSession()` currently performs database reads through the shared global Prisma client. It must complete before opening a school-scoped transaction; the transaction callback must then use only the transaction client.
3. The tenant-manager/global school enumeration flow needs an explicit privileged control-plane design. Its access should remain server-authorized and auditable, and must not gain access merely because a tenant context is absent.
4. Do not apply context automatically inside `getSession()`: it is used by both tenant-bound and cross-tenant control-plane paths, and its current database lookup occurs before any transaction wrapper.
5. This first pass is not yet a complete route/job inventory. It does not establish that every access path is correctly school-scoped.

### Phase 0 remaining

- Enumerate all route handlers and service modules that import `prisma` and access school-owned models.
- Map each model in the ownership inventory to read/write callsites and identify raw SQL, nested writes, relation filters, and transactions that span multiple tenant-owned models.
- Inventory cron, scheduled, queue/outbox, email, billing, Drive, Google Chat, Live Quiz, and cleanup jobs; classify each as school-bound, system-wide, or privileged.
- Trace all tenant-manager and school-admin paths, including operations that intentionally span multiple schools.
- Reconcile multi-parent relationships and scalar-only IDs against actual handler/service queries.


## Phase 0 progress — access-path mapping (25 December 2026)

**Status:** first representative source pass recorded; Phase 0 remains open.

See the new [SAGA tenant-isolation access-path register](./tenant-isolation-access-path-register.md). It separates:
- authenticated school-bound requests;
- pre-session authentication and identity resolution;
- Tenant Manager / cross-school control-plane operations;
- school-admin operations that may also be performed by the verified Tenant Manager;
- daily billing cron and the separately protected, currently unscheduled Live Quiz outbox worker;
- route-triggered provider/email work and operator-only scripts;
- known raw SQL/row-lock patterns, transaction boundaries and multi-parent ownership concerns.

### Confirmed source-level design constraints

- The current session's `schoolId` is revalidated against the User row in `getSession()`. The transaction API must consume this verified principal, not a raw route/body/header value.
- Complete `getSession()` before opening a tenant transaction because it currently uses the shared Prisma client. Once inside the tenant callback, protected queries must use only the transaction client.
- Resolve authorization and perform protected reads/writes within one transaction boundary; wrapping only the second query after an unscoped resolver leaves an authorization/use gap.
- The first review identified a tenant-predicate-first improvement for `findPublishedStudentQuiz()`: the quiz and question data are loaded by ID before the helper verifies its related Subject school. The helper currently returns null on mismatch, but this query should be reworked before RLS.
- Tenant Manager, billing cron and Live Quiz outbox processing are intentionally cross-school. They require explicit privileged/system capabilities, never an implicit bypass when school context is missing.
- Provider calls to Google Drive/Chat, R2 and email are not atomic with Postgres; do not hold interactive database transactions open during network calls.
- No historical object deletion or owner-managed Drive permission revocation is part of this cycle.

### Next Phase 0 completion tasks

1. Enumerate all tenant-sensitive model operations and Prisma imports across route handlers, server actions, shared services and scripts.
2. Trace every ID-based API from input to authorized parent, child rows and final write; include Drive/R2 file and permission paths.
3. Complete the raw-SQL and interactive-transaction register, including lock ordering and cross-model transaction boundaries.
4. Finish Tenant Manager / school-admin capability classification and all cron, outbox, retry and post-commit paths.
5. Produce a model-to-route coverage matrix with explicit exceptions and unresolved ownership paths.

**Do not implement the transaction helper or RLS yet.** The first pass is useful design evidence but not exhaustive enough to safely retrofit all callsites. Phase 1 begins only after the Phase 0 completion tasks and unresolved blockers are documented.


### Model-to-route coverage index

A separate [58-model-to-route index](./tenant-isolation-model-route-coverage.md) now records the direct query references surfaced for every Prisma model name. The source-index pass surfaced direct `.find*` references for 47 models; 11 did not return a direct match and may still be accessed through nested reads/writes, unique-key methods, raw SQL or transaction-client calls. This is a search coverage measure, not proof of complete CRUD callsite coverage. The remaining completion work is to search write operations and nested mutations and reconcile each route/service/script to its owning school.


## Foundation artifacts created in this cycle

- [Tenant database ownership inventory](./tenant-database-ownership-inventory.md) — all 58 Prisma models, direct school key, inherited ownership and root/auth/system classifications.
- [Tenant-isolation access-path register](./tenant-isolation-access-path-register.md) — representative routes/services, authentication boundaries, cross-school paths, cron/outbox, raw SQL, lock and external-provider findings.
- [Model-to-route coverage index](./tenant-isolation-model-route-coverage.md) — source-index reference for all 58 model names plus representative create/upsert search results.
- [Transaction-context ADR](./tenant-isolation-transaction-context-adr.md) — proposed ordinary request transaction contract, read-only ordering, relation ownership rules, privileged/system design gates and synthetic test requirements.

## Phase 0 status after this source pass

**Substantial foundation prepared; Phase 0 is not closed.** We searched all 58 Prisma model names for direct read references, then ran targeted create/upsert, update and delete searches and reviewed representative route source. Raw SQL / `FOR UPDATE` searches found additional auth, submission, gradebook, LMS, roster, portal-account, Drive audit and Live Quiz lock paths.

Still required before helper implementation:
- Finish the full route-ID → authorized parent → child read/write chain for each large domain, particularly attachments/Drive, activities/submissions, quiz result/manual-grade/download and Live Quiz.
- Complete `updateMany`, `deleteMany`, `createMany`, nested writes and all raw-SQL callsite searches; code search results are not an exhaustive static analyzer.
- Confirm every multi-parent relation and lock order against the actual handler transactions.
- Resolve database-layer authorization for cross-school Tenant Manager dashboards and narrow system roles for billing cron / Live Quiz outbox. These are hard blockers to an RLS-ready design.
- Confirm public school metadata, authentication, health checks and operational audit paths are separately classified.

No application source code has been changed yet. The transaction helper remains intentionally unimplemented until these gates are resolved; this avoids introducing an apparently reusable wrapper that cannot safely serve authentication, privileged control-plane and system-worker workloads.


### Tenant Manager / school-admin privilege inventory expanded

The access-path register now includes a targeted route-by-route map for `requireTenantManager()`, `requireSchoolAdmin(schoolId)`, `tenantManagerIdentity()` and direct `isTenantManager` checks. It distinguishes true cross-school platform routes (global school dashboard, selected-school invoices, selected-school admin management, optional global payment export) from mixed school-admin routes where a Tenant Manager is accepted as an exception, and from announcement / fixed-school Drive audit routes that grant an elevated capability while retaining a school filter.

This confirms that "Tenant Manager" is not one uniform DB scope. The helper/authorization design must preserve:
- **ordinary school admin:** target school equals the verified principal's school;
- **Tenant Manager cross-school action:** explicit platform capability plus an independently validated target school;
- **Tenant Manager in own-school product workflows:** retain the normal own-school query boundary;
- **fixed-school operational audit:** use a specific configured school boundary and separate provider-owner protections.

A custom GUC like `app.is_tenant_manager=true` supplied by a request is not an acceptable privileged database design. The database-side least-privilege mechanism for actual cross-school routes remains an unresolved blocker.
