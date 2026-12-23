# SAGA Live Quiz — All-user Production release

**Status:** Production deployment READY (2026-12-23) · Neon Production migration already applied · all-user Live Quiz enabled  
**Release version:** `0.60.0-beta.6` (current package/footer version; this capacity-only change did not bump the app version)

## Purpose and integration

SAGA Live Quiz adds a teacher-hosted, Kahoot-style synchronous mode to the existing Learning Management feature. It reuses `LmsQuiz` and `LmsQuizQuestion`; it does not create a second question bank or replace the normal LMS attempt flow.

Live Quiz session records and points are separate from academic attempts, assessment items, grade calculations, and Record Scores. Live-game points, speed bonuses, streaks, and rank must never be written to academic grade fields.

## General-availability access policy

- The feature is available to every regular, authenticated, non-demo SAGA teacher and student. There is no selected-teacher allowlist, school cohort, invitation-only gate, or per-account activation.
- Any eligible teacher can host only a published, supported quiz in a class they own in their own school. A teacher cannot control another teacher's session.
- Any eligible student can join with the six-digit PIN only when enrolled in the relevant class in the same school. Students cannot access sessions they have not joined; existing participant checks still apply to answers, presence, replay, leaderboard, feedback and leaving.
- Demo accounts remain blocked. Other roles do not receive teacher-host or student-player controls; their access continues to follow existing SAGA role boundaries.
- The per-session participant ceiling is 50 in Production by default, with a hard ceiling of 100. This is a resource safeguard, not an identity restriction. Each teacher may keep at most three active sessions at a time.
- `SAGA_LIVE_QUIZ_JOIN_CODE_SECRET` must contain at least 32 bytes. The PIN is never stored in plaintext; only a keyed HMAC digest is persisted.
- `SAGA_LIVE_QUIZ_ENABLED` and `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED` are independent switches. Enable both, together with `NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER`, only in the reviewed Production deployment. Local/development defaults remain off.
- Upstash is optional and currently unconfigured. Without it, the app uses PostgreSQL-backed short polling/SSE. Use the 50-person initial session ceiling and monitor Production database polling, function usage, and reconnect behavior before considering any further increase; the hard ceiling remains 100.
- After a session is completed or cancelled, the host and students who joined can submit a 1–5 rating, issue tags, and an optional comment (maximum 1,500 characters). Feedback is tenant-scoped, tied to the authenticated account/session, limited to one editable record per user/session, and never enters the academic gradebook.

## Production release checklist

1. The additive Live Quiz migration is already applied atomically on Neon Production `main`; its SHA-256 checksum is `2e413b18ced50e64bafe7331e60182081efdea467258cc8e9f636ac2e2cf19af`, with 39 applied steps in `_prisma_migrations`. Do not rerun it or add a Vercel build-time migration hook.
2. Preserve the existing 19 December Neon snapshot. A replacement manual snapshot was rejected because the project's snapshot limit is reached.
3. Keep the server-only HMAC key; remove/ignore the obsolete teacher-ID allowlist variable. Set `SAGA_LIVE_QUIZ_MAX_PARTICIPANTS=50`; the Production value is verified at 50.
4. Completed 2026-12-23: Vercel Production deployment `dpl_3s9cmKH5bWggCxQs3kYDhxKH6E8Y` is READY from `main` commit `dbbc37da6a72e729eeb4e36f8a93031499dbf87a`; aliases `my.sagaportal.online` and `sagaportal.online` resolve to this deployment with no alias error.
5. Verify that teachers can host their own published classes, enrolled same-school students can join, and non-owners, non-enrolled students, cross-school accounts and demo users are denied.
6. Monitor function/Neon usage, join/reconnect behavior and support reports. Keep the capacity ceiling until measured usage supports an increase. To disable Live Quiz, turn off the UI and server runtime switches in a subsequent deliberate Production deployment. Preserve completed session records.

## Implemented feature foundation

- Reuses the existing LMS quiz question bank and snapshots question/settings data at session creation.
- Lets a teacher restore active session controls after a page refresh; the one-time PIN is retained only in that browser tab's session storage and is never recoverable from the server.
- Adds separate session, participant, answer receipt, and ordered event tables in the applied Production migration.
- Generates six-digit join PINs using cryptographic randomness. Only a keyed HMAC digest is stored; the plaintext PIN is returned once to the authenticated host.
- Verifies school tenancy, teacher ownership, and student enrollment.
- Refreshes student presence with authenticated heartbeats; the host receives total joined and recently connected counts, with a 45-second freshness window.
- Adds an IndexedDB answer outbox for local persistence while a student device is offline or reconnecting.
- Uses monotonically increasing event sequence numbers for durable replay.
- Uses server receipt time for answer eligibility. Ordered question-window events let the server preserve an answer received before a host advance even if the transaction commits afterward; the browser's queued timestamp is diagnostic only and cannot make a late answer appear on time.
- Applies bounded grace-period handling; grace answers receive no speed bonus.
- Calculates game-only points on the server. A client cannot submit its own correctness, score, or speed bonus.
- Ranks participants by game points, then correct answers, then join order. Hosts see full names; students see only their own label and anonymized peer labels, plus their own rank.
- The first player slice supports Single Choice, Multiple Choice, True/False, and Image Choice questions. Fill-in-the-blank, Matching, Ordering, Image Marking, Range Slider, Short Answer, and Essay remain available in regular LMS quizzes but are excluded from Live Quiz until corresponding answer controls and review behavior are implemented.

## Authenticated API surface

| Method and path | Purpose |
|---|---|
| `POST /api/lms/quizzes/:id/live-sessions` | Teacher creates a session from a published LMS quiz and receives the six-digit PIN once |
| `GET /api/lms/quizzes/:id/live-sessions` | Authenticated owner restores the active session without reissuing the one-time PIN |
| `POST /api/lms/live-quiz/join` | Enrolled student joins using the PIN |
| `POST /api/lms/live-quiz/sessions/:sessionId/control` | Host starts, pauses, resumes, advances, completes, or cancels a session |
| `POST /api/lms/live-quiz/sessions/:sessionId/answers` | Student submits an idempotent answer receipt |
| `GET /api/lms/live-quiz/sessions/:sessionId/events?after=:sequence` | Authenticated durable replay, or a short-lived SSE sequence notification stream when the `Accept` header requests `text/event-stream` |
| `POST /api/lms/live-quiz/sessions/:sessionId/heartbeat` | Enrolled student refreshes presence; stale reconnects are recorded in the event log |
| `POST /api/lms/live-quiz/sessions/:sessionId/leave` | Student marks the participant as left and updates lobby counts |
| `GET /api/lms/live-quiz/sessions/:sessionId/leaderboard` | Host sees named game leaderboard; students see anonymized peers and their own rank |

Every route above requires `SAGA_LIVE_QUIZ_ENABLED=true`. The local/example default is false; the Production value is true in the READY 2026-12-23 deployment `dpl_3s9cmKH5bWggCxQs3kYDhxKH6E8Y` from `dbbc37da6a72e729eeb4e36f8a93031499dbf87a`. The student/teacher client UI has a separate public gate, `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED`, also true in that Production deployment.

## Session lifecycle and scoring rules

- The host can start only a waiting session.
- Pause stores the remaining timer and accumulated active time; resume restores the remaining time without counting the paused interval against the player's speed score.
- A host can advance the current question, finish the final question, complete early, or cancel the session.
- Students may submit one final answer per question. Retries with the same idempotency key return the original receipt; a second key cannot create a second answer for the same participant/question.
- The server records receipt time before taking the session row lock. An answer is accepted before the question deadline, accepted during the configured grace interval without a speed bonus, or marked late.
- The server revalidates participant enrollment before accepting answers.
- Student question events are built through the existing LMS safe-question serializer; answer-key fields never go to students.
- The answer API stores only game points and answer receipt metadata. It does not create `LmsQuizAttempt`, `LmsQuizResponse`, assessment, or gradebook records.

## Intermittent connectivity behavior

1. The student client must save a selected answer to IndexedDB before attempting the network request.
2. It must display **Saved on this device — waiting to sync** until a server receipt is confirmed.
3. It retries with the same idempotency key and uses the event replay cursor after reconnecting.
4. The IndexedDB entry is removed only after the original answer receipt is confirmed.
5. A fully offline device cannot receive the next question or live classroom state.
6. A browser timestamp is not trusted as proof that an answer arrived before the deadline. The configured grace window gives short disruptions a bounded recovery period; a longer outage can still result in a late receipt. The current student player displays this distinction and keeps queued answers in IndexedDB until SAGA returns a receipt.

## Current interactive UI slice

The teacher launcher and student PIN player are integrated into the teacher Class Learning list and student Lessons and Quizzes workspace for all eligible authenticated non-demo teacher/student accounts. They are gated by the public `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED` flag (false in local/example environments; true in the current Production deployment). The server-side `SAGA_LIVE_QUIZ_ENABLED` gate is independently required (also true in the current Production deployment). The teacher can create a session, share the one-time PIN, and start, pause, resume, advance, complete, or cancel. The host panel shows a named game leaderboard and connected counts. Students can join with a PIN, answer supported choice questions, and view an anonymized class leaderboard with their own rank. The client stores selected answers in IndexedDB before sending them, retries with the same idempotency key, and uses a short-lived Server-Sent Events (SSE) connection for event-sequence and session-state notifications, then retrieves only the safe, role-authorized event fields through the authenticated JSON replay endpoint. The stream rotates after about 22 seconds and reconnects using `Last-Event-ID`; a 15-second JSON replay fallback remains active when streaming is unavailable. The stream carries no question, answer, or identity payload. This first transport still polls the durable database event sequence from the server; it is not a shared Pub/Sub service or a WebSocket. The initial all-user release retains the database-backed transport and a 50-participant per-session ceiling while operational usage is measured.


## Shared realtime provider evaluation — 2026-12-06

### Current baseline

The current SSE bridge is a bounded serverless fallback. Each open stream polls the durable PostgreSQL session sequence every 1.5 seconds, refreshes presence counts periodically, and closes after about 22 seconds so the browser can reconnect and replay from its cursor. It is tenant-scoped and has passed a 12-client PostgreSQL-backed stream test, but it still creates repeated database reads for every connected stream. It is not shared Pub/Sub.

### Provider comparison

| Option | Fit for SAGA | Trade-off |
|---|---|---|
| Database-polled SSE | Keep as correctness fallback | No extra provider and PostgreSQL remains authoritative, but every open connection repeatedly queries the database and cross-instance notification is achieved by polling |
| Upstash Redis REST Pub/Sub | **Chosen first development POC** | HTTP `PUBLISH` and `SUBSCRIBE` commands; `SUBSCRIBE` streams updates through SSE. Lightweight session wake-ups fit the current one-way notification path. It does not provide durable replay or per-channel auth middleware by itself |
| Upstash Realtime (Redis Streams + Pub/Sub + SSE) | Alternative if richer realtime features are needed | Adds channel middleware and stream history/reconnect features, but is more than the current sequence-hint transport requires |
| Ably Pub/Sub | Viable alternative | Managed realtime network and client SDKs. Its Free package currently includes 500 MAUs, 6 million messages/month, and 500 concurrent connections/channels; exceeding a free allowance can restrict service until the next month |
| Vercel Functions WebSockets | Not selected for this one-way update path | WebSockets are generally available on Vercel Functions, but each connection is pinned to one Function instance and shared room/pub-sub state still requires an external store. Live Quiz currently sends answers over HTTP and needs server-to-client notifications, so SSE remains a simpler protocol |
| Neon Postgres LISTEN/NOTIFY | Not selected as the cross-instance broker | Notifications are session-scoped; Neon documents that listeners are lost when compute suspends. A serverless listener therefore cannot be treated as a durable subscriber |

Provider references:
- Upstash Redis REST API and Pub/Sub command documentation: https://upstash.com/docs/redis/features/restapi
- Upstash Realtime quickstart: https://upstash.com/docs/realtime/overall/quickstart
- Upstash Realtime channel authorization: https://upstash.com/docs/realtime/features/middleware
- Upstash Realtime reconnect/history: https://upstash.com/docs/realtime/features/history
- Ably Free package: https://ably.com/docs/platform/pricing/free
- Vercel WebSockets: https://vercel.com/docs/functions/websockets
- Vercel WebSocket GA announcement: https://vercel.com/changelog/websocket-support-is-now-generally-available
- Neon compute lifecycle and session context: https://neon.com/docs/introduction/compute-lifecycle

### Recommended proof-of-concept architecture

1. PostgreSQL remains the source of truth for the session state, answer receipts, and ordered event history. Do not move correctness, scoring, or academic-grade data into Redis or the realtime provider.
2. Publish only a small wake-up message such as `{ sessionId, eventSequence }` to a channel namespaced by school and session. Do not broadcast student names, answer bodies, correct answers, join PINs, or question snapshots through Pub/Sub. The optional adapter now uses the school ID and session ID in its server-side channel name.
3. Authenticate realtime subscriptions in the SAGA events route before opening the server-side Redis subscription. Resolve the session from PostgreSQL and verify either the owning teacher or a joined, currently enrolled student in the same school. Channel names are not authorization; the Redis token never reaches the browser.
4. On a wake-up, the client calls the existing authenticated JSON event-replay endpoint with its last processed sequence. The endpoint remains responsible for role authorization, tenant isolation, payload allowlisting, and gap-free durable replay.
5. Use a transactional outbox written in the same database transaction as event sequence changes before relying on Pub/Sub for production delivery. The publisher can retry undelivered outbox rows. Keep the database-polled SSE path available as a fallback while the provider or outbox publisher is unavailable.
6. Keep provider credentials server-only. The browser receives no Redis REST token or unrestricted publisher credential.

The development adapter uses Upstash Redis REST `PUBLISH` and `SUBSCRIBE`; Upstash documents the REST API for serverless/HTTP environments and its `SUBSCRIBE` response is Server-Sent Events. SAGA authorizes the teacher/student request before opening the server-side subscription and keeps the standard Redis token server-only. Unlike Upstash Realtime, this lightweight Pub/Sub path does not provide stream history or channel middleware. PostgreSQL remains authoritative, and reconnect recovery uses the existing JSON replay endpoint. A provider account and measured multi-instance test are still required before deciding whether this path is suitable for a classroom workload.

Ably is the fallback candidate if the POC shows that a fully managed realtime provider is worth its additional vendor dependency. Vercel WebSockets can be revisited if Live Quiz later needs sustained bidirectional messaging, but they do not remove the need for shared external state. Neon LISTEN/NOTIFY should not be used as the only notification path for serverless connections.

### POC exit criteria — no production enablement

- Test at least 50 concurrent streams across multiple sessions and two schools, then increase toward a realistic class peak.
- Confirm a message published by one Function instance reaches subscribers connected to other instances.
- Confirm an unauthorized school, non-enrolled student, left participant, and non-owning teacher cannot subscribe to a session channel.
- Force disconnects and reconnects; confirm subscribers catch up through the PostgreSQL replay cursor without missing or applying an answer twice.
- Simulate provider outage, publisher retry, duplicate/out-of-order wake-ups, and outbox backlog; the database replay path must preserve correctness.
- Measure p50/p95 notification latency, provider command usage, PostgreSQL query reduction, Vercel function duration, and reconnect behavior.
- Verify that realtime messages contain only session/sequence hints and no student identity, answer, question-key, join-code, or grade data.

**Decision:** continue with the lightweight Redis REST Pub/Sub adapter for a controlled development proof-of-concept. This is not a production provider adoption. No dependency, Upstash account, environment variable, Vercel cron, Neon migration, or feature gate is configured by this work. Keep the bounded SSE bridge and PostgreSQL replay as the fallback until the proof-of-concept passes the exit criteria.

## Optional Upstash Redis REST Pub/Sub wake-up POC

The development branch includes an optional server-only Redis REST Pub/Sub adapter. When `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are configured in a non-production test environment, committed session mutations send an ephemeral `{sessionId,eventSequence}` wake-up hint to the session channel. Authenticated SSE subscribers listen only after the existing events route has verified the owning teacher or enrolled participant. The subscriber accepts only an exact same-session, sequence-only payload, then wakes the stream to re-read the durable session row from PostgreSQL.

The SSE bridge keeps a slower PostgreSQL poll active while Pub/Sub is configured. If the provider is unavailable, malformed, or drops a message, the poll and authenticated JSON replay path still synchronize the client. The provider token remains server-only; it is never sent to a browser. The adapter adds no third-party package dependency.

**POC limitation:** session mutations now create an outbox row in the same PostgreSQL transaction as their event when the provider is configured. A lease-based dispatcher claims rows with `FOR UPDATE SKIP LOCKED`, publishes only the tenant/session/sequence hint, marks successful delivery, and releases failed rows with bounded exponential backoff. After 12 failed attempts a row is dead-lettered for operator inspection instead of retrying forever. Successfully published rows are purged in batches of at most 500 after seven days; the dispatcher reports the remaining dead-letter count. A protected `GET /api/cron/live-quiz-outbox` endpoint can drain due rows using `CRON_SECRET`; it is intentionally not added to `vercel.json` because the current Hobby schedule is not suitable for classroom realtime retries. Route requests also attempt a small immediate batch. The provider is still unconfigured and has not been exercised against a live Upstash account. A disposable PostgreSQL test now passes 50 database-polled SSE readers across four sessions in two schools; this validates the fallback stream factory and tenant/session isolation only. It does not prove Upstash delivery, cross-Vercel-instance fan-out, provider quotas, or production connection capacity. Do not configure production credentials or enable the runtime based on this integration alone.

## Not yet implemented

The current engine and player UI are not yet a complete Kahoot-like product. The next work still includes:

- Expanded teacher host dashboard with full participant list, individual connection/presence detail, and leaderboard presentation.
- Expanded student answer controls for the remaining LMS question types and richer connection-quality / retry guidance.
- External scheduling and an operator workflow for inspecting or replaying dead-lettered outbox rows. The queue has bounded retry and retention, but no live provider credentials are configured.
- Automatic finalization/expiry of abandoned sessions. Stale browsers are excluded from the connected count after 45 seconds; their persisted participant rows remain until the student leaves or a future cleanup flow runs.
- Full leaderboard beyond the first 100 ranked entries in the host view, and richer student leaderboard paging.
- Authenticated HTTP/API end-to-end tests with real teacher/student authorization and enrollment fixtures; real browser/device testing; a larger concurrent connection and load/quota test; and accessibility/mobile checks. The disposable PostgreSQL suite exercises persistence races and the production SSE stream factory, but does not replace those higher-level tests.
- Optional teacher-reviewed import to an existing assessment item, with correctness-only values and explicit confirmation. No automatic grade import.

## Feedback collection

The host and joined student screens display the feedback form only after a session reaches COMPLETED or CANCELLED. The authenticated API resolves the user and school from the SAGA session, checks host ownership or student enrollment/participation, and upserts one record per session and user. The form collects a 1–5 rating, up to five predefined tags, and an optional short comment. It does not collect student numbers, email addresses, or academic scores. The host can open an anonymized review panel with the average rating, rating distribution, common tags, and comments; it never returns student names or account identifiers. A joined student can refresh the player after the session ends and re-enter the same PIN from tab-scoped session storage to recover the feedback form. The session-owning teacher can also refresh and restore the completed or cancelled session panel to review the feedback summary. Terminal-session PIN recovery is allowed only for an existing participant; new students cannot enter a closed session. An explicit Leave action or Close session action clears the saved tab PIN.

## PostgreSQL integration checks

The dedicated GitHub Actions workflow `.github/workflows/live-quiz-postgres-integration.yml` starts a disposable PostgreSQL 16 service named `saga_live_quiz_ci`. It creates only the parent-table primary keys needed by the proposed Live Quiz migration, applies that migration to this throwaway database, and runs `npm run test:live-quiz-postgres`.

The database suite checks the migration, feedback uniqueness and rating constraints, PostgreSQL locking, and durable outbox claim/retry SQL, including concurrent worker claims, tenant-scoped session metadata, safe retry scheduling, and idempotent acknowledgement. The deterministic dispatcher suite separately checks delivery success, retry backoff, and lost claims.

The database suite checks:
- School-scoped session reads and participant/session ownership boundaries
- Concurrent device joins resolving to one participant per student/session
- Session-row locking serializing concurrent answer receipts and event sequence increments
- Same-key retries returning the original receipt, and different-key duplicate answers being rejected
- Atomic participant counter updates and ordered, cursor-paginated event replay
- Fifty concurrent SSE readers distributed across four sessions and two schools; each reader observes only its own session sequence transition, with tenant-scoped polling, stream cancellation, and reconnect snapshots from the latest durable cursor

This now includes a PostgreSQL-backed exercise of the production SSE stream factory with twelve simultaneous client streams. It verifies that all connected clients observe a durable sequence advance, that a foreign school's session is not visible through the tenant-scoped store, that the SSE payload carries only a sequence/session snapshot, that clients can cancel streams, and that a reconnect receives the latest durable sequence. It is still not a full authenticated HTTP end-to-end suite: route authentication, real teacher/student sessions, browser execution, broad load/quota testing, and accessibility/mobile checks remain required. The suite uses only the disposable CI PostgreSQL service; it does not connect to Neon or apply the migration to a shared database.

## Known limitations for the initial all-user release

The exact code commit passed the dedicated Live Quiz PostgreSQL migration/persistence workflow, LMS and Class Workspace regression, Prisma validation, TypeScript, ESLint, Next.js production compilation, dependency security and secret scanning. The initial release is available to all eligible authenticated teachers and students, with the per-session capacity bound and operational limitations below.

The first class may expose rough edges. The following gaps are accepted for that first run: authenticated browser/device E2E is not complete; Upstash cross-instance fan-out is unproven and no provider credentials are configured; the fallback SSE transport polls PostgreSQL every 1.5 seconds; dead-letter inspection/replay has no operator UI or scheduled worker; abandoned sessions need manual cleanup; only Single Choice, Multiple Choice, True/False and Image Choice are supported; leaderboard paging and accessibility/mobile/load coverage remain incomplete. Keep the class cap at 50 while monitoring the first all-user release; do not increase beyond the existing hard ceiling of 100 without measured database-polling and reconnect evidence.

The non-negotiable boundaries remain server-side teacher ownership and role enforcement, school/class tenancy, student enrollment and participant checks, safe question/event projections, PIN secrecy, idempotent answer receipts, and complete separation from academic grades. Any future grade import is a separate teacher-approved feature.


## Refreshed development branch — 20 December 2026

The Live Quiz engine baseline is merged to `main`, with the all-user access policy available to all eligible authenticated non-demo teachers and students. The Neon Production migration remains applied. The Production teaser/UI/runtime switches are enabled in READY deployment `dpl_3s9cmKH5bWggCxQs3kYDhxKH6E8Y` from commit `dbbc37da6a72e729eeb4e36f8a93031499dbf87a`; the current configured session cap is 50 and the hard ceiling remains 100.
## Implemented feature foundation

- Reuses the existing LMS quiz question bank and snapshots question/settings data at session creation.
- Lets a teacher restore active session controls after a page refresh; the one-time PIN is retained only in that browser tab's session storage and is never recoverable from the server.
- Adds separate session, participant, answer receipt, and ordered event tables in the applied Production migration.
- Generates six-digit join PINs using cryptographic randomness. Only a keyed HMAC digest is stored; the plaintext PIN is returned once to the authenticated host.
- Verifies school tenancy, teacher ownership, and student enrollment.
- Refreshes student presence with authenticated heartbeats; the host receives total joined and recently connected counts, with a 45-second freshness window.
- Adds an IndexedDB answer outbox for local persistence while a student device is offline or reconnecting.
- Uses monotonically increasing event sequence numbers for durable replay.
- Uses server receipt time for answer eligibility. Ordered question-window events let the server preserve an answer received before a host advance even if the transaction commits afterward; the browser's queued timestamp is diagnostic only and cannot make a late answer appear on time.
- Applies bounded grace-period handling; grace answers receive no speed bonus.
- Calculates game-only points on the server. A client cannot submit its own correctness, score, or speed bonus.
- Ranks participants by game points, then correct answers, then join order. Hosts see full names; students see only their own label and anonymized peer labels, plus their own rank.
- The first player slice supports Single Choice, Multiple Choice, True/False, and Image Choice questions. Fill-in-the-blank, Matching, Ordering, Image Marking, Range Slider, Short Answer, and Essay remain available in regular LMS quizzes but are excluded from Live Quiz until corresponding answer controls and review behavior are implemented.

## Authenticated API surface

| Method and path | Purpose |
|---|---|
| `POST /api/lms/quizzes/:id/live-sessions` | Teacher creates a session from a published LMS quiz and receives the six-digit PIN once |
| `GET /api/lms/quizzes/:id/live-sessions` | Authenticated owner restores the active session without reissuing the one-time PIN |
| `POST /api/lms/live-quiz/join` | Enrolled student joins using the PIN |
| `POST /api/lms/live-quiz/sessions/:sessionId/control` | Host starts, pauses, resumes, advances, completes, or cancels a session |
| `POST /api/lms/live-quiz/sessions/:sessionId/answers` | Student submits an idempotent answer receipt |
| `GET /api/lms/live-quiz/sessions/:sessionId/events?after=:sequence` | Authenticated durable replay, or a short-lived SSE sequence notification stream when the `Accept` header requests `text/event-stream` |
| `POST /api/lms/live-quiz/sessions/:sessionId/heartbeat` | Enrolled student refreshes presence; stale reconnects are recorded in the event log |
| `POST /api/lms/live-quiz/sessions/:sessionId/leave` | Student marks the participant as left and updates lobby counts |
| `GET /api/lms/live-quiz/sessions/:sessionId/leaderboard` | Host sees named game leaderboard; students see anonymized peers and their own rank |

Every route above requires `SAGA_LIVE_QUIZ_ENABLED=true`. The local/example default is false; the Production value is true in the READY 2026-12-23 deployment `dpl_3s9cmKH5bWggCxQs3kYDhxKH6E8Y` from `dbbc37da6a72e729eeb4e36f8a93031499dbf87a`. The student/teacher client UI has a separate public gate, `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED`, also true in that Production deployment.

## Session lifecycle and scoring rules

- The host can start only a waiting session.
- Pause stores the remaining timer and accumulated active time; resume restores the remaining time without counting the paused interval against the player's speed score.
- A host can advance the current question, finish the final question, complete early, or cancel the session.
- Students may submit one final answer per question. Retries with the same idempotency key return the original receipt; a second key cannot create a second answer for the same participant/question.
- The server records receipt time before taking the session row lock. An answer is accepted before the question deadline, accepted during the configured grace interval without a speed bonus, or marked late.
- The server revalidates participant enrollment before accepting answers.
- Student question events are built through the existing LMS safe-question serializer; answer-key fields never go to students.
- The answer API stores only game points and answer receipt metadata. It does not create `LmsQuizAttempt`, `LmsQuizResponse`, assessment, or gradebook records.

## Intermittent connectivity behavior

1. The student client must save a selected answer to IndexedDB before attempting the network request.
2. It must display **Saved on this device — waiting to sync** until a server receipt is confirmed.
3. It retries with the same idempotency key and uses the event replay cursor after reconnecting.
4. The IndexedDB entry is removed only after the original answer receipt is confirmed.
5. A fully offline device cannot receive the next question or live classroom state.
6. A browser timestamp is not trusted as proof that an answer arrived before the deadline. The configured grace window gives short disruptions a bounded recovery period; a longer outage can still result in a late receipt. The current student player displays this distinction and keeps queued answers in IndexedDB until SAGA returns a receipt.

## Current interactive UI slice

The teacher launcher and student PIN player are integrated into the teacher Class Learning list and student Lessons and Quizzes workspace for all eligible authenticated non-demo teacher/student accounts. They are gated by the public `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED` flag (false in local/example environments; true in the current Production deployment). The server-side `SAGA_LIVE_QUIZ_ENABLED` gate is independently required (also true in the current Production deployment). The teacher can create a session, share the one-time PIN, and start, pause, resume, advance, complete, or cancel. The host panel shows a named game leaderboard and connected counts. Students can join with a PIN, answer supported choice questions, and view an anonymized class leaderboard with their own rank. The client stores selected answers in IndexedDB before sending them, retries with the same idempotency key, and uses a short-lived Server-Sent Events (SSE) connection for event-sequence and session-state notifications, then retrieves only the safe, role-authorized event fields through the authenticated JSON replay endpoint. The stream rotates after about 22 seconds and reconnects using `Last-Event-ID`; a 15-second JSON replay fallback remains active when streaming is unavailable. The stream carries no question, answer, or identity payload. This first transport still polls the durable database event sequence from the server; it is not a shared Pub/Sub service or a WebSocket. The initial all-user release retains the database-backed transport and a 50-participant per-session ceiling while operational usage is measured.


## Shared realtime provider evaluation — 2026-12-06

### Current baseline

The current SSE bridge is a bounded serverless fallback. Each open stream polls the durable PostgreSQL session sequence every 1.5 seconds, refreshes presence counts periodically, and closes after about 22 seconds so the browser can reconnect and replay from its cursor. It is tenant-scoped and has passed a 12-client PostgreSQL-backed stream test, but it still creates repeated database reads for every connected stream. It is not shared Pub/Sub.

### Provider comparison

| Option | Fit for SAGA | Trade-off |
|---|---|---|
| Database-polled SSE | Keep as correctness fallback | No extra provider and PostgreSQL remains authoritative, but every open connection repeatedly queries the database and cross-instance notification is achieved by polling |
| Upstash Redis REST Pub/Sub | **Chosen first development POC** | HTTP `PUBLISH` and `SUBSCRIBE` commands; `SUBSCRIBE` streams updates through SSE. Lightweight session wake-ups fit the current one-way notification path. It does not provide durable replay or per-channel auth middleware by itself |
| Upstash Realtime (Redis Streams + Pub/Sub + SSE) | Alternative if richer realtime features are needed | Adds channel middleware and stream history/reconnect features, but is more than the current sequence-hint transport requires |
| Ably Pub/Sub | Viable alternative | Managed realtime network and client SDKs. Its Free package currently includes 500 MAUs, 6 million messages/month, and 500 concurrent connections/channels; exceeding a free allowance can restrict service until the next month |
| Vercel Functions WebSockets | Not selected for this one-way update path | WebSockets are generally available on Vercel Functions, but each connection is pinned to one Function instance and shared room/pub-sub state still requires an external store. Live Quiz currently sends answers over HTTP and needs server-to-client notifications, so SSE remains a simpler protocol |
| Neon Postgres LISTEN/NOTIFY | Not selected as the cross-instance broker | Notifications are session-scoped; Neon documents that listeners are lost when compute suspends. A serverless listener therefore cannot be treated as a durable subscriber |

Provider references:
- Upstash Redis REST API and Pub/Sub command documentation: https://upstash.com/docs/redis/features/restapi
- Upstash Realtime quickstart: https://upstash.com/docs/realtime/overall/quickstart
- Upstash Realtime channel authorization: https://upstash.com/docs/realtime/features/middleware
- Upstash Realtime reconnect/history: https://upstash.com/docs/realtime/features/history
- Ably Free package: https://ably.com/docs/platform/pricing/free
- Vercel WebSockets: https://vercel.com/docs/functions/websockets
- Vercel WebSocket GA announcement: https://vercel.com/changelog/websocket-support-is-now-generally-available
- Neon compute lifecycle and session context: https://neon.com/docs/introduction/compute-lifecycle

### Recommended proof-of-concept architecture

1. PostgreSQL remains the source of truth for the session state, answer receipts, and ordered event history. Do not move correctness, scoring, or academic-grade data into Redis or the realtime provider.
2. Publish only a small wake-up message such as `{ sessionId, eventSequence }` to a channel namespaced by school and session. Do not broadcast student names, answer bodies, correct answers, join PINs, or question snapshots through Pub/Sub. The optional adapter now uses the school ID and session ID in its server-side channel name.
3. Authenticate realtime subscriptions in the SAGA events route before opening the server-side Redis subscription. Resolve the session from PostgreSQL and verify either the owning teacher or a joined, currently enrolled student in the same school. Channel names are not authorization; the Redis token never reaches the browser.
4. On a wake-up, the client calls the existing authenticated JSON event-replay endpoint with its last processed sequence. The endpoint remains responsible for role authorization, tenant isolation, payload allowlisting, and gap-free durable replay.
5. Use a transactional outbox written in the same database transaction as event sequence changes before relying on Pub/Sub for production delivery. The publisher can retry undelivered outbox rows. Keep the database-polled SSE path available as a fallback while the provider or outbox publisher is unavailable.
6. Keep provider credentials server-only. The browser receives no Redis REST token or unrestricted publisher credential.

The development adapter uses Upstash Redis REST `PUBLISH` and `SUBSCRIBE`; Upstash documents the REST API for serverless/HTTP environments and its `SUBSCRIBE` response is Server-Sent Events. SAGA authorizes the teacher/student request before opening the server-side subscription and keeps the standard Redis token server-only. Unlike Upstash Realtime, this lightweight Pub/Sub path does not provide stream history or channel middleware. PostgreSQL remains authoritative, and reconnect recovery uses the existing JSON replay endpoint. A provider account and measured multi-instance test are still required before deciding whether this path is suitable for a classroom workload.

Ably is the fallback candidate if the POC shows that a fully managed realtime provider is worth its additional vendor dependency. Vercel WebSockets can be revisited if Live Quiz later needs sustained bidirectional messaging, but they do not remove the need for shared external state. Neon LISTEN/NOTIFY should not be used as the only notification path for serverless connections.

### POC exit criteria — no production enablement

- Test at least 50 concurrent streams across multiple sessions and two schools, then increase toward a realistic class peak.
- Confirm a message published by one Function instance reaches subscribers connected to other instances.
- Confirm an unauthorized school, non-enrolled student, left participant, and non-owning teacher cannot subscribe to a session channel.
- Force disconnects and reconnects; confirm subscribers catch up through the PostgreSQL replay cursor without missing or applying an answer twice.
- Simulate provider outage, publisher retry, duplicate/out-of-order wake-ups, and outbox backlog; the database replay path must preserve correctness.
- Measure p50/p95 notification latency, provider command usage, PostgreSQL query reduction, Vercel function duration, and reconnect behavior.
- Verify that realtime messages contain only session/sequence hints and no student identity, answer, question-key, join-code, or grade data.

**Decision:** continue with the lightweight Redis REST Pub/Sub adapter for a controlled development proof-of-concept. This is not a production provider adoption. No dependency, Upstash account, environment variable, Vercel cron, Neon migration, or feature gate is configured by this work. Keep the bounded SSE bridge and PostgreSQL replay as the fallback until the proof-of-concept passes the exit criteria.

## Optional Upstash Redis REST Pub/Sub wake-up POC

The development branch includes an optional server-only Redis REST Pub/Sub adapter. When `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are configured in a non-production test environment, committed session mutations send an ephemeral `{sessionId,eventSequence}` wake-up hint to the session channel. Authenticated SSE subscribers listen only after the existing events route has verified the owning teacher or enrolled participant. The subscriber accepts only an exact same-session, sequence-only payload, then wakes the stream to re-read the durable session row from PostgreSQL.

The SSE bridge keeps a slower PostgreSQL poll active while Pub/Sub is configured. If the provider is unavailable, malformed, or drops a message, the poll and authenticated JSON replay path still synchronize the client. The provider token remains server-only; it is never sent to a browser. The adapter adds no third-party package dependency.

**POC limitation:** session mutations now create an outbox row in the same PostgreSQL transaction as their event when the provider is configured. A lease-based dispatcher claims rows with `FOR UPDATE SKIP LOCKED`, publishes only the tenant/session/sequence hint, marks successful delivery, and releases failed rows with bounded exponential backoff. After 12 failed attempts a row is dead-lettered for operator inspection instead of retrying forever. Successfully published rows are purged in batches of at most 500 after seven days; the dispatcher reports the remaining dead-letter count. A protected `GET /api/cron/live-quiz-outbox` endpoint can drain due rows using `CRON_SECRET`; it is intentionally not added to `vercel.json` because the current Hobby schedule is not suitable for classroom realtime retries. Route requests also attempt a small immediate batch. The provider is still unconfigured and has not been exercised against a live Upstash account. A disposable PostgreSQL test now passes 50 database-polled SSE readers across four sessions in two schools; this validates the fallback stream factory and tenant/session isolation only. It does not prove Upstash delivery, cross-Vercel-instance fan-out, provider quotas, or production connection capacity. Do not configure production credentials or enable the runtime based on this integration alone.

## Not yet implemented

The current engine and player UI are not yet a complete Kahoot-like product. The next work still includes:

- Expanded teacher host dashboard with full participant list, individual connection/presence detail, and leaderboard presentation.
- Expanded student answer controls for the remaining LMS question types and richer connection-quality / retry guidance.
- External scheduling and an operator workflow for inspecting or replaying dead-lettered outbox rows. The queue has bounded retry and retention, but no live provider credentials are configured.
- Automatic finalization/expiry of abandoned sessions. Stale browsers are excluded from the connected count after 45 seconds; their persisted participant rows remain until the student leaves or a future cleanup flow runs.
- Full leaderboard beyond the first 100 ranked entries in the host view, and richer student leaderboard paging.
- Authenticated HTTP/API end-to-end tests with real teacher/student authorization and enrollment fixtures; real browser/device testing; a larger concurrent connection and load/quota test; and accessibility/mobile checks. The disposable PostgreSQL suite exercises persistence races and the production SSE stream factory, but does not replace those higher-level tests.
- Optional teacher-reviewed import to an existing assessment item, with correctness-only values and explicit confirmation. No automatic grade import.

## Feedback collection

The host and joined student screens display the feedback form only after a session reaches COMPLETED or CANCELLED. The authenticated API resolves the user and school from the SAGA session, checks host ownership or student enrollment/participation, and upserts one record per session and user. The form collects a 1–5 rating, up to five predefined tags, and an optional short comment. It does not collect student numbers, email addresses, or academic scores. The host can open an anonymized review panel with the average rating, rating distribution, common tags, and comments; it never returns student names or account identifiers. A joined student can refresh the player after the session ends and re-enter the same PIN from tab-scoped session storage to recover the feedback form. The session-owning teacher can also refresh and restore the completed or cancelled session panel to review the feedback summary. Terminal-session PIN recovery is allowed only for an existing participant; new students cannot enter a closed session. An explicit Leave action or Close session action clears the saved tab PIN.

## PostgreSQL integration checks

The dedicated GitHub Actions workflow `.github/workflows/live-quiz-postgres-integration.yml` starts a disposable PostgreSQL 16 service named `saga_live_quiz_ci`. It creates only the parent-table primary keys needed by the proposed Live Quiz migration, applies that migration to this throwaway database, and runs `npm run test:live-quiz-postgres`.

The database suite checks the migration, feedback uniqueness and rating constraints, PostgreSQL locking, and durable outbox claim/retry SQL, including concurrent worker claims, tenant-scoped session metadata, safe retry scheduling, and idempotent acknowledgement. The deterministic dispatcher suite separately checks delivery success, retry backoff, and lost claims.

The database suite checks:
- School-scoped session reads and participant/session ownership boundaries
- Concurrent device joins resolving to one participant per student/session
- Session-row locking serializing concurrent answer receipts and event sequence increments
- Same-key retries returning the original receipt, and different-key duplicate answers being rejected
- Atomic participant counter updates and ordered, cursor-paginated event replay
- Fifty concurrent SSE readers distributed across four sessions and two schools; each reader observes only its own session sequence transition, with tenant-scoped polling, stream cancellation, and reconnect snapshots from the latest durable cursor

This now includes a PostgreSQL-backed exercise of the production SSE stream factory with twelve simultaneous client streams. It verifies that all connected clients observe a durable sequence advance, that a foreign school's session is not visible through the tenant-scoped store, that the SSE payload carries only a sequence/session snapshot, that clients can cancel streams, and that a reconnect receives the latest durable sequence. It is still not a full authenticated HTTP end-to-end suite: route authentication, real teacher/student sessions, browser execution, broad load/quota testing, and accessibility/mobile checks remain required. The suite uses only the disposable CI PostgreSQL service; it does not connect to Neon or apply the migration to a shared database.

## Known limitations for the initial all-user release

The exact code commit passed the dedicated Live Quiz PostgreSQL migration/persistence workflow, LMS and Class Workspace regression, Prisma validation, TypeScript, ESLint, Next.js production compilation, dependency security and secret scanning. The initial release is available to all eligible authenticated teachers and students, with the per-session capacity bound and operational limitations below.

The first class may expose rough edges. The following gaps are accepted for that first run: authenticated browser/device E2E is not complete; Upstash cross-instance fan-out is unproven and no provider credentials are configured; the fallback SSE transport polls PostgreSQL every 1.5 seconds; dead-letter inspection/replay has no operator UI or scheduled worker; abandoned sessions need manual cleanup; only Single Choice, Multiple Choice, True/False and Image Choice are supported; leaderboard paging and accessibility/mobile/load coverage remain incomplete. Keep the class cap at 50 while monitoring the first all-user release; do not increase beyond the existing hard ceiling of 100 without measured database-polling and reconnect evidence.

The non-negotiable boundaries remain server-side teacher ownership and role enforcement, school/class tenancy, student enrollment and participant checks, safe question/event projections, PIN secrecy, idempotent answer receipts, and complete separation from academic grades. Any future grade import is a separate teacher-approved feature.


## Refreshed development branch — 20 December 2026

The Live Quiz engine baseline is merged to `main`, with the all-user access policy available to all eligible authenticated non-demo teachers and students. The Neon Production migration remains applied. The Production teaser/UI/runtime switches are enabled in READY deployment `dpl_3s9cmKH5bWggCxQs3kYDhxKH6E8Y` from commit `dbbc37da6a72e729eeb4e36f8a93031499dbf87a`; the current configured session cap is 50 and the hard ceiling remains 100.


## Production capacity update — 2026-12-23

- PR #355 was merged to `main` as `dbbc37da6a72e729eeb4e36f8a93031499dbf87a`. The code fallback and the Production-only `SAGA_LIVE_QUIZ_MAX_PARTICIPANTS` setting are both 50.
- Vercel Production deployment `dpl_3s9cmKH5bWggCxQs3kYDhxKH6E8Y` is READY. Both canonical aliases, `my.sagaportal.online` and `sagaportal.online`, resolve to this exact deployment; no alias error was reported.
- The hard per-session ceiling remains 100. Teacher ownership, same-school enrollment, participant checks, PIN secrecy, answer idempotency and separation from academic grading are unchanged.
- The first 10-minute post-deployment runtime scan found no error/fatal log entries. Authenticated teacher/student browser acceptance and a sustained 50-client classroom load test have not been performed; monitor the first real sessions before considering any higher capacity.
- No Neon migration, database branch, paid provider, new deployment workflow, or Live Quiz activation-switch change was needed for this capacity adjustment.
