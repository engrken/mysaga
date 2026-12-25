# SAGA transaction-scoped tenant context — architecture decision record

**Status:** proposed foundation; not yet approved for implementation  
**Scope:** SAGA Portal only  
**Related documents:** [development cycle](./tenant-isolation-development-cycle.md), [ownership inventory](./tenant-database-ownership-inventory.md), [access-path register](./tenant-isolation-access-path-register.md), [model-to-route coverage](./tenant-isolation-model-route-coverage.md)  
**Database access:** none; this is a source-derived design proposal.

## Context

SAGA uses one shared Prisma client backed by `PrismaPg` and a pooled PostgreSQL runtime connection. The authenticated portal session is an HMAC-signed `fcu_portal_session` cookie. `getSession()` verifies the JWT and reloads its subject from the database, checking current role, school, account state, email verification, subscription state and credential-change timestamps.

There are three materially different access classes:

1. Normal authenticated requests that must operate inside exactly one school.
2. Pre-session authentication/verification and public school-discovery operations.
3. Explicit cross-school platform control-plane and system-job operations, including Tenant Manager dashboards, daily billing reminders and Live Quiz outbox dispatch.

A single permissive "tenant context optional" helper would collapse these boundaries and is rejected.

## Proposed decision for ordinary authenticated requests

Introduce a server-only transaction wrapper for a single verified school principal. This is a design target; implementation remains gated on Phase 0 inventory completion.

Conceptual contract:

```ts
type SchoolTransactionMode = "read-write" | "read-only";

withSchoolTransaction(
  principal: VerifiedSessionPrincipal,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: {
    mode?: SchoolTransactionMode;
    maxWait?: number;
    timeout?: number;
  }
): Promise<T>
```

The eventual implementation must:

1. Receive a principal derived from `getSession()` / `requireRole()` / `requireSchoolAdmin()`, not from the request body, query string, URL segment, header, cookie payload read without verification, or user-supplied school identifier.
2. Complete the current `getSession()` lookup before opening the school transaction. `getSession()` currently queries through the shared global Prisma client; calling it after RLS is enabled without a separate auth design would not have tenant context.
3. Open one Prisma interactive transaction and set the school context on that same transaction connection with a transaction-local setting, conceptually `SELECT set_config('app.current_school_id', $1, true)`.
4. Pass the transaction client to every protected repository/service/route operation within the callback. Do not call the global `prisma` client inside the protected callback.
5. Fail closed for missing/blank principal or school identity. A missing context must never be interpreted as platform-admin or system access.
6. Avoid session-level `SET`, connection-global mutable state, and nested interactive transactions. Helpers must accept and reuse an existing `Prisma.TransactionClient` where they participate in a larger atomic operation.
7. Use fixed, parameterized SQL for context setup and raw queries. No string-concatenated tenant IDs.
8. Keep transaction callbacks short and database-only; never hold a pooled database connection open while waiting for Google, R2, Upstash or email network calls.

The helper must not weaken existing route-level role, enrollment, class ownership, file entitlement or business-rule checks. RLS is defense in depth, not a substitute for application authorization.

## Read-only transaction mode

Some existing Google Drive audit/readiness operations execute `SET TRANSACTION READ ONLY` as the first statement in a transaction. PostgreSQL requires transaction characteristics to be established before the first query.

Therefore transaction initialization order must be mode-aware:

- **Read-write:** begin transaction → set transaction-local school context → execute protected statements.
- **Read-only:** begin transaction → `SET TRANSACTION READ ONLY` as the first SQL statement → set transaction-local school context → execute protected SELECTs.

Do not implement a generic context setter that always runs before a caller's read-only transaction setup. Add a regression test for this ordering before adapting existing audit/readiness endpoints.

## Context source and identity rules

- Trust `schoolId` only after the current session has been verified and reconciled with the database User row.
- The JWT `schoolId` claim is checked by `getSession()`; it is not an independent source of tenant authority.
- A school slug, route `schoolId`, enrollment ID, Subject ID, file ID or quiz ID is a resource selector, not a principal.
- For school-admin routes, route target school must equal the authenticated school. Existing verified Tenant Manager exceptions need a separate capability path.
- Do not automatically set school context inside `getSession()`. It is used by authentication, public, tenant-manager and ordinary school-bound flows, and may need to run before a target school is known.
- Demo identities remain read-only and must not acquire write authority from the tenant context.

## Relation ownership rules

- Direct `schoolId` rows compare their school key with the context.
- Relation-inherited rows derive school ownership through authoritative database parent relations.
- Where a row has multiple ownership paths, every relevant parent must agree on the same school.
- Do not infer ownership from caller-supplied scalar IDs, file keys, polymorphic `AuditEvent.entityId`, opaque question IDs or provider file IDs.
- Add query-predicate-first lookups where current code loads a child by ID and only checks parent school afterward (the current LMS student quiz lookup is a known example).
- Preserve the existing 19 school-scoped FK relationships from PR #354, but do not treat them as complete coverage of the 58-model graph.

## Explicit exceptions — unresolved design gates

### Authentication and public discovery

Login, registration, forgot-password, verification, Quick Check, invitation redemption and OAuth identity linking may operate before a verified session exists. They must use narrow account-proof-based flows; a request's school selector cannot become trusted merely because it appears in a signed or well-formed body.

The public school selector needs an explicit projection of metadata safe to enumerate without ordinary tenant context. It must not expose tenant-controlled private configuration.

### Tenant Manager / cross-school control plane

Current `requireTenantManager()` authorizes operations that enumerate and aggregate multiple schools. Per-school manager actions target a selected school; global dashboards span all schools.

**Unresolved:** determine how those two operation types will be authorized at the database layer without creating a caller-settable `is_admin` GUC or a broad runtime-role RLS bypass. Candidate designs include a narrowly privileged database role/connection for platform operations, or a reviewed database-enforced authorization function/capability. No candidate is implemented or selected here.

### Scheduled/system work

- Daily tenant billing reminders scan invoices across schools and send per-school mail.
- Live Quiz outbox worker claims a global queue, joins sessions to obtain the owning school, then publishes only a tenant/session/sequence hint and updates retry/published state.
- These are system identities, not authenticated teachers/students.

**Unresolved:** define narrowly scoped system database privileges and per-school execution phases. Global outbox claim/cleanup rights must not imply general access to academic or tenant data. Do not treat a missing user context as permission to run a system job.

### External-provider effects

Drive permission grants/reconciliation, Google Chat Space/membership operations, R2 object checks and email occur outside a database transaction. Keep short DB transactions around state reads/writes; use idempotency, ownership revalidation and explicit retry records around provider effects. Preserve owner-managed Google Drive permissions and legacy objects.

## RLS trust limitation

A PostgreSQL custom setting such as `app.current_school_id` is context supplied by trusted server code, not authentication. A custom GUC is not inherently protected from arbitrary SQL executed with the same runtime database role. RLS using the setting helps prevent accidental missing predicates and ordinary application cross-school mistakes; it does not independently contain arbitrary SQL injection, compromised application code or a compromised runtime credential.

The eventual RLS plan must include:
- least-privilege runtime role without superuser or `BYPASSRLS`;
- separate reviewed handling for table owners and `FORCE ROW LEVEL SECURITY`;
- parameterized SQL and injection prevention;
- explicit platform/system capability design;
- policy tests for missing context and conflicting parent school IDs.

## Required tests before application rollout

Use only synthetic, disposable PostgreSQL fixtures—never SAGA Neon for this cycle.

1. Missing or blank context denies reads and writes.
2. Two synthetic schools can access their own records; cross-school reads and writes fail.
3. Multi-parent mismatches fail even when one parent is in the expected school.
4. Nested create/update/delete operations preserve same-school relationships.
5. Raw SQL, row locks and relation filters obey context.
6. Read-only mode is established before context initialization.
7. Rollback clears transaction-local context; a reused pooled connection cannot retain the prior school.
8. Concurrent transactions on one pool do not observe each other's school settings.
9. Public/authentication flows and platform/system paths follow their separately authorized contracts.
10. Provider calls happen outside long-lived transactions; retry paths preserve owner and tenant identity.

## Decision status

This ADR does not authorize:
- RLS or `FORCE ROW LEVEL SECURITY`;
- production migrations, DDL/DML, role/grant/ownership changes;
- Neon compute/branch/query access;
- changes to Production credentials or environment;
- deployment, merge, or workflow dispatch.

The next work is to finish the Phase 0 route/model call graph and resolve the privileged/system design. Only then should the ordinary school transaction wrapper be implemented and validated against disposable PostgreSQL.
