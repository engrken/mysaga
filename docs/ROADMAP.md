# SAGA Portal Technical Roadmap

Last reviewed: 2026-12-15

This file is the repository's source of truth for the active development milestone and the next handoff. Keep only one milestone active at a time.

## Production baseline

- Repository: `engrken/mysaga`; default branch: `main`.
- Last verified production deployment before this milestone: commit `4d930f99f866bb542706b144bd3df314337cd87f` (2026-12-14), Vercel state `READY`.
- Release baseline before this milestone: `0.51.0-beta.1`.
- Stack: Next.js 16.4.6, React 19.3.0, Prisma 7.10.1, PostgreSQL/Neon, Node.js 24.x, Vercel.
- Core product areas already present: multi-school tenancy, teacher/student portals, gradebook and grade publication, attendance, LMS lessons/quizzes/assignments/resources, rubric grading, class chats/Google Chat integration, Google Drive upload integration, reports, Learning Hub, tenant management, and manual billing records.
- Infrastructure guardrails: production-only live testing; non-main Vercel deployments remain disabled by `vercel.json`; do not create Neon preview branches or run test/seed workloads against Neon.

## Active milestone — M1: Single session resolution for LMS activity badges

Status: implemented on a review branch; production deployment not authorized.

The badge endpoint previously called `requireRole("STUDENT")` and then `requireRole("TEACHER")`. Both call `getSession()`, which verifies the signed session and performs a current-user database lookup. M1 changes the route to resolve `getSession()` once, then branch on the returned role.

Acceptance criteria:
- Exactly one `getSession()` call per badge request.
- Preserve current signed-session validation, disabled-user/school/subscription checks, and role-specific authorization.
- Preserve demo responses, enrollment ownership, school/teacher filters, academic-period filters, unread lesson and pending assignment/review calculations.
- Preserve `Cache-Control: private, no-store`.
- No schema migration, environment-variable change, or Neon database operation.
- Regression test asserts one session-resolution call and the existing tenant/period/access constraints.
- Review branch must pass relevant GitHub Actions checks; local `npm run type-check`, `npm run lint`, and `npm run build` remain required before production approval.

## Next milestone — M2: Google Drive private-access migration inventory

Do not start M2 until M1 is accepted. First deliverable should be a read-only inventory of SAGA-referenced Drive files and their permission state (direct, inherited, anyone, user, or domain). Do not revoke existing permissions until a tested replacement access path is available for every affected teacher/student workflow.

Known reason for priority: current Drive helper creates or upgrades `Anyone with the link · Viewer` permissions and is called by teacher lesson/material and student submission flows. Privacy Notice and Terms disclose this behavior. The replacement must account for SAGA email versus connected Google email differences and must not proxy large files through Vercel by default.

## Existing work kept separate

- PR #267 (Tiptap 3.35.2 alignment) is open and its five reported GitHub Actions workflows passed on its head commit; it has not been merged or deployed.
- PR #224 (Live Quiz) remains draft and is not production-ready. Keep all runtime flags disabled and do not apply its migration to Neon.
- PR #160 (Cognix database health reporting) remains draft and is not part of M1.

## Release and handoff rules

- Update the package version, lockfile version, and `src/data/releases.json` together using the existing fix/feature/major policy.
- Footer build identity comes from Vercel's `VERCEL_GIT_COMMIT_SHA`; populate release `deploymentBuildId` only after the actual production deployment exists.
- One cohesive review update per milestone. Do not merge or deploy without explicit owner approval.
- Record scope before implementation and exact changes, tests, database/environment impact, and next-agent instructions in `docs/DEV_LOG.md`.
