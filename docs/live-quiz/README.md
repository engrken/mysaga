# SAGA Live Quiz — Development Engine

**Status:** Draft development PR #336 · runtime and UI gates disabled · no production migration, merge, or deployment performed  
**Development branch:** `feature/live-quiz-current-main-20261220`  
**Release version:** Not assigned. Development only; no release version or footer change is included.

> **Class-readiness gate:** This branch adds authenticated HTTP lifecycle coverage, a disposable-PostgreSQL 90-student concurrency regression, a server-enforced 90-participant ceiling, all nine auto-graded objective question formats, owner-only PIN rotation, host-only roster pagination, and a fail-closed production Pub/Sub gate. Chromium CI now exercises the authenticated student player at desktop, tablet and mobile viewport sizes, including keyboard answer selection and local IndexedDB recovery after a simulated temporary HTTP 503; it also exercises the teacher host controls and lifecycle in a signed-in browser. These are CI browser smokes, not physical-device, real-network-offline, or screen-reader acceptance. The feature is not ready for actual classes until a real Upstash account is exercised for multi-instance fan-out/outage/retry and measured against the expected class size, the region/latency path is accepted, and real signed-account device/accessibility tests and the retention/operator gates are complete. Keep both runtime/UI flags false until those gates and a separately approved release are complete.

## Purpose and integration

SAGA Live Quiz adds a teacher-hosted, Kahoot-style synchronous mode to the existing Learning Management feature. It reuses `LmsQuiz` and `LmsQuizQuestion`; it does not create a second question bank or replace the normal LMS attempt flow.

Live Quiz session records and points are separate from academic attempts, assessment items, grade calculations, and Record Scores. Live-game points, speed bonuses, streaks, and rank must never be written to academic grade fields.

## Release and database guardrails

- This branch and its draft PR are for GitHub development only. Do not merge, deploy to Preview, or deploy to Production as part of this work.
- Production teaser release is separate and informational only.
- `NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER` controls the teaser. `SAGA_LIVE_QUIZ_ENABLED` is a separate server-only runtime gate and remains disabled in Production.
- The committed Prisma migration is a review proposal only. It has not been applied to Neon or any other database.
- Do not configure the join-code secret in Production until the complete engine has passed review and an approved deployment is prepared.
- Keep the SAGA release/footer version unchanged during this development phase.

## Implemented development foundation

- Reuses the existing LMS quiz question bank and snapshots question/settings data at session creation.
- Lets a teacher restore active session controls after a page refresh; the one-time PIN is retained only in that browser tab's session storage and is never recoverable from the server. An owner-only, rate-limited PIN rotation endpoint lets the teacher replace a lost or exposed code; the former PIN is invalidated, and only a new HMAC digest is stored.
- Adds separate session, participant, answer receipt, and ordered event tables in a proposed migration.
- Generates six-digit join PINs using cryptographic randomness. Only a keyed HMAC digest is stored; the plaintext PIN is returned once to the authenticated host.
- Verifies school tenancy, teacher ownership, and student enrollment.
- Refreshes student presence with authenticated heartbeats every 30 seconds; connected status uses a 90-second freshness window. Fresh connected heartbeats conditionally update only the participant row, avoiding the shared session lock; a stale/disconnected heartbeat still enters the locked transaction and appends its ordered reconnect event.
- Adds an IndexedDB answer outbox for local persistence while a student device is offline or reconnecting.
- Uses monotonically increasing event sequence numbers for durable replay.
- Uses server receipt time for answer eligibility. Ordered question-window events let the server preserve an answer received before a host advance even if the transaction commits afterward; the browser's queued timestamp is diagnostic only and cannot make a late answer appear on time.
- Applies bounded grace-period handling; grace answers receive no speed bonus.
- Calculates game-only points on the server. A client cannot submit its own correctness, score, or speed bonus.
- Ranks participants by game points, then correct answers, then join order. Hosts see full names and can page through the roster in 100-row pages; students see only anonymized peer labels on the top page, plus their own separate rank.
- The player supports nine auto-graded objective formats: Single Choice, Multiple Choice, True/False, Image Choice, Fill in the Blanks, Matching, Ordering, Image Marking, and Range Slider. Short Answer and Essay remain in the regular LMS Quiz because they require manual review.

## Development API surface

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
| `POST /api/lms/live-quiz/sessions/:sessionId/rotate-pin` | Owning teacher replaces an active session PIN; the former PIN is invalidated and the new PIN is returned once |
| `GET /api/lms/live-quiz/sessions/:sessionId/leaderboard?offset=:n` | Owner pages the named roster in 100-row pages; students always receive anonymized peer labels and their own rank |
| `GET /api/lms/live-quiz/operations/outbox` | School administrator views a 30-day school-scoped queue summary, runtime/provider status, actionable health state and up to 20 recent dead letters |
| `POST /api/lms/live-quiz/operations/outbox` | School administrator requeues one dead letter with row locking, bounded retries and an audit event; rejected while runtime/provider gates are off |

Every route above requires `SAGA_LIVE_QUIZ_ENABLED=true`; session creation also requires `SAGA_LIVE_QUIZ_JOIN_CODE_SECRET` (at least 32 bytes). In Production the server also fails closed unless `UPSTASH_REDIS_REST_URL` is a valid HTTPS endpoint and `UPSTASH_REDIS_REST_TOKEN` is present. Both are server-only values. The flag defaults to false in the example environment and remains false in Production. The student/teacher client UI has a separate public gate, `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED`, which also defaults to false.

## Automated 90-student regression coverage

The authenticated HTTP end-to-end workflow now seeds 90 synthetic, same-school students in its disposable PostgreSQL database and submits simultaneous 90-student join, answer, and heartbeat bursts. It checks distinct participant creation, accepted server receipts, persisted answer count, and refreshed presence. For the heartbeat burst, the test deliberately holds an exclusive lock on the shared session row and requires all 90 already-connected students to refresh their participant rows within 10 seconds before that lock is released. It also sends two simultaneous heartbeat requests for one stale participant and checks that both succeed while only one ordered reconnect event is appended; non-enrolled/cross-school heartbeat requests remain denied. This is a repeatable application/transaction regression test, not a measurement of Production Vercel capacity, Neon CU-hours, or real Upstash fan-out. The separate live-provider classroom-load gate remains open and must use an actual configured provider before any classroom activation.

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
4. The IndexedDB entry is removed after SAGA returns a receipt or a definitive terminal payload rejection (`400`, `409`, `413` or `422`). Network failures and `401`, `403`, `404`, `408`, `423`, `429` and `5xx` responses preserve the unconfirmed answer: these may reflect a lost connection, expired sign-in, changed enrollment/authorization, cross-school session concealment or temporary service state—not proof that the server received the answer. The student must return with the account that originally joined the session. Entries are read by the exact session and participant IDs; the join endpoint reuses that participant identity for the same student, while a different student receives a distinct participant and cannot replay the first student's queue through the client.
5. A fully offline device cannot receive the next question or live classroom state.
6. A browser timestamp is not trusted as proof that an answer arrived before the deadline. The configured grace window gives short disruptions a bounded recovery period; a longer outage can still result in a late receipt. The current student player displays this distinction and keeps queued answers in IndexedDB until SAGA returns a receipt.
7. When a host or student tab becomes visible again, or is restored from the back-forward cache, the client immediately requests durable event replay. The student also refreshes presence and retries the participant-scoped IndexedDB answer queue. Hidden tabs do not issue resume requests; overlapping heartbeat triggers are coalesced. If older question answers remain queued, the student panel surfaces a recovery message rather than showing an idle current-question state with no indication that prior answers are still unconfirmed. Normal Leave remains blocked while the student's participant-scoped queue contains unconfirmed answers. The student may explicitly discard those local retry copies from a two-step confirmation shown only while the joined participant has pending items. The action deletes only that browser's IndexedDB entries for the exact session and participant; it does not call a server delete, retract a request already in flight, or undo a receipt SAGA may already have stored. The confirmation warns that receipt status can remain unknown. Students should keep the queue and rejoin with the original account unless they deliberately accept that loss of local retry capability. If the session has already reached `COMPLETED` or `CANCELLED`, a student with an existing participant record in the same school can use the original join PIN to reopen a recovery-only view. The server returns no live question and does not reconnect or update presence, append an event, or require the student's current enrollment/activity window for this participant-only recovery. A different student or cross-school account cannot enter the terminal recovery view.

## Current interactive UI slice

The development-only teacher launcher and student PIN player are integrated into the teacher Class Learning list and student Lessons and Quizzes workspace. They are gated by the public `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED` flag, which defaults to false. The server-side `SAGA_LIVE_QUIZ_ENABLED` gate is independently required. The teacher can create a session, share the one-time PIN, replace a lost/exposed PIN, and start, pause, resume, advance, complete, or cancel. The host panel shows joined/connected counts and a named leaderboard with 100-row pagination. Students can join with a PIN, answer all nine supported objective question formats, and view an anonymized top leaderboard page plus their own rank. The client stores selected answers in IndexedDB before sending them, retries with the same idempotency key, and uses a short-lived Server-Sent Events (SSE) connection for event-sequence and session-state notifications, then retrieves actual allowlisted events through the authenticated JSON replay endpoint. The stream rotates after about 22 seconds and reconnects using the event cursor; if SSE is unavailable or errors, the host and student clients start authenticated JSON replay fallbacks at 30-second and 15-second intervals respectively; the timer is stopped again after SSE reconnects. Returning to a visible tab or restoring it from the browser back-forward cache immediately triggers durable event replay, student answer-outbox sync, and student presence refresh; heartbeat requests are coalesced while one is in flight. When configured, the server uses the Upstash Redis REST Pub/Sub adapter to send small wake-up hints; PostgreSQL remains authoritative for the session state, answer receipts, and ordered event history. If the provider is unavailable or a notification is missed, the slower authenticated replay path remains the recovery mechanism. The browser never receives the Redis token. Production activation fails closed unless the server-side Upstash HTTPS URL and token are configured. Keep both UI/runtime gates disabled until live-provider tests, measured classroom-load checks, accessibility, and full-device testing complete.


## Shared realtime provider evaluation — 2026-12-06

### Initial database-polling baseline (historical)

The first proof-of-concept used a 1.5-second PostgreSQL poll per open stream and closed after about 22 seconds. That is now the unconfigured development/test fallback only; it is not the required Production transport. The database-polled path has subsequently been exercised with 50 concurrent readers across four sessions and two schools in disposable PostgreSQL.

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
5. Use a transactional outbox written in the same database transaction as event sequence changes before relying on Pub/Sub for production delivery. The publisher can retry undelivered outbox rows. The authenticated browser JSON replay path is the recovery fallback for missed or unavailable provider wake-ups. The fast database-polled SSE path is reserved for unconfigured development/test environments.
6. Keep provider credentials server-only. The browser receives no Redis REST token or unrestricted publisher credential.

The development adapter uses Upstash Redis REST `PUBLISH` and `SUBSCRIBE`; Upstash documents the REST API for serverless/HTTP environments and its `SUBSCRIBE` response is Server-Sent Events. SAGA authorizes the teacher/student request before opening the server-side subscription and keeps the standard Redis token server-only. Unlike Upstash Realtime, this lightweight Pub/Sub path does not provide stream history or channel middleware. PostgreSQL remains authoritative, and reconnect recovery uses the existing JSON replay endpoint. The code is implemented, but no live Upstash account has been connected or exercised in this development environment; a real multi-instance test and quota/capacity measurement are still required. The provider contract suite now also runs an in-process REST/SSE protocol harness with distinct publisher, host and student transport instances. It verifies same-session fan-out, school/session channel isolation, server-only authorization headers, duplicate/out-of-order wake-up hints, publisher failure/recovery and subscription cleanup. This verifies SAGA's adapter behavior against a controlled protocol simulator only; it does not prove live Upstash delivery or cross-Vercel-instance behavior.

Ably is the fallback candidate if the POC shows that a fully managed realtime provider is worth its additional vendor dependency. Vercel WebSockets can be revisited if Live Quiz later needs sustained bidirectional messaging, but they do not remove the need for shared external state. Neon LISTEN/NOTIFY should not be used as the only notification path for serverless connections.

### POC exit criteria — no production enablement

- Test at least 50 concurrent streams across multiple sessions and two schools, then increase toward a realistic class peak.
- Confirm a message published by one Function instance reaches subscribers connected to other instances.
- Confirm an unauthorized school, non-enrolled student, left participant, and non-owning teacher cannot subscribe to a session channel.
- Force disconnects and reconnects; confirm subscribers catch up through the PostgreSQL replay cursor without missing or applying an answer twice.
- Simulate provider outage, publisher retry, duplicate/out-of-order wake-ups, and outbox backlog; the database replay path must preserve correctness.
- Measure p50/p95 notification latency, provider command usage, PostgreSQL query reduction, Vercel function duration, and reconnect behavior.
- Verify that realtime messages contain only session/sequence hints and no student identity, answer, question-key, join-code, or grade data.

**Decision:** the lightweight Redis REST Pub/Sub adapter is integrated as the shared notification path, with a transactional PostgreSQL outbox and durable replay fallback. This is not a production provider adoption: no Upstash account or credentials have been configured or tested here. The Production runtime gate now requires a valid Upstash HTTPS URL and server-side token, but do not enable that gate until provider fan-out, failure/retry behavior, capacity, and command usage pass the exit criteria.

## Optional Upstash Redis REST Pub/Sub wake-up POC

The development branch includes an optional server-only Redis REST Pub/Sub adapter. When `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are configured in a non-production test environment, committed session mutations send an ephemeral `{sessionId,eventSequence}` wake-up hint to the session channel. Authenticated SSE subscribers listen only after the existing events route has verified the owning teacher or enrolled participant. The subscriber accepts only an exact same-session, sequence-only payload, then wakes the stream to re-read the durable session row from PostgreSQL.

When Pub/Sub is configured, the server-side SSE bridge waits for provider hints and does not poll PostgreSQL while the provider is idle. Each hint triggers a bounded reread of the durable session snapshot; the bridge closes within its short stream window so the browser can reconnect. If the provider subscriber fails, the stream closes promptly so the browser can use its durable JSON replay fallback. If SSE is unavailable or errors, the student client starts its 15-second authenticated JSON replay fallback and the host starts its 30-second fallback; each timer stops after SSE reconnects. PostgreSQL remains the durable cursor/replay source. The server-side 1.5-second database-poll mode is used only when no provider is configured in development/test. The provider token remains server-only; it is never sent to a browser. The adapter adds no third-party package dependency. Its server-side transport uses Upstash's REST `SUBSCRIBE` SSE endpoint and `PUBLISH` endpoint ([Upstash REST API Pub/Sub documentation](https://upstash.com/docs/redis/features/restapi#subscribe--publish-commands)). Pub/Sub messages are fire-and-forget and are not the durable history; missed wake-up hints are recovered from the PostgreSQL event cursor.

**Current implementation and limits:** session mutations create an outbox row in the same PostgreSQL transaction as the event when the provider is configured. A lease-based dispatcher claims rows with `FOR UPDATE SKIP LOCKED`, publishes only the tenant/session/sequence wake-up hint, marks successful delivery, and applies bounded exponential backoff; after 12 failures the item is dead-lettered. Published wake-up rows older than seven days are cleaned in batches of at most 500, while session events, answers and audit history are retained. Route event commits attempt a small provider drain immediately. The protected `GET /api/cron/live-quiz-outbox` endpoint has a named 15-minute Vercel Schedule for retry/retention maintenance only; it is not the classroom realtime transport. The schedule honors the server kill switch and requires `CRON_SECRET`. Provider delivery and cross-instance fan-out are not live-verified. Automated coverage includes 50 concurrent SSE-reader integration clients, the 90-student authenticated HTTP join/answer burst on a disposable database, and the in-process provider protocol harness described above. The provider-stream regression holds the Pub/Sub subscription idle for 100 ms with a 20 ms database-fallback interval and asserts zero session-row reads before the actual hint; it also verifies a single reread after the hint, prompt closure after subscriber failure, and the no-provider PostgreSQL fallback. These checks still do not prove Vercel/Neon Production capacity or real Upstash delivery.

## Audit hardening — request limits, receipt recovery and local-data handling

- The server enforces a maximum of 90 active unique student participants per session inside the session-locked join transaction. A previously joined participant can reconnect without consuming a second slot; a participant marked LEFT must acquire an available slot before rejoining. A 91st enrolled student receives HTTP 409 without a participant row.
- Small JSON command bodies are bounded before parsing: PIN join 1 KB, host control 1 KB and session creation settings 4 KB. The reader checks a declared Content-Length and counts streamed bytes so chunked bodies cannot bypass the limit. Answer submissions use a separate 16 KB ceiling; the protected outbox recovery endpoint uses 4 KB.
- Same participant/question retries using a different idempotency key resolve to the one durable answer receipt. The duplicate local retry copy is acknowledged, but the UI explicitly tells the student that the duplicate retry was not applied and that the original receipt was recovered. A genuinely new answer with no existing receipt is rejected after a terminal session.
- Participant presence now uses one 90-second freshness window in join, heartbeat, leaderboard/stream and Leave counts. This keeps the displayed connected total consistent across endpoints.
- The Privacy Notice is version 2.22 and the Terms are version 2026-12-20.1. They describe game-only scoring, host/peer leaderboard visibility, school-defined server retention, and browser-local IndexedDB retry copies. The local retry copy is not encrypted by the SAGA application; students should use a trusted device/profile and sign out when using a shared device. Local copies remain until confirmed or explicitly discarded, and may be lost when browser site data/profile storage is cleared.

## Automated browser smoke coverage

The authenticated HTTP workflow installs Playwright and Chromium only inside its disposable GitHub Actions job. It first runs the independent 90-student API burst and 91st-participant rejection check, then exercises the student UI at 1440×900, 820×1180 and 390×844 viewports. The mobile scenario verifies keyboard answer selection, local IndexedDB retry persistence after a page reload and same-account rejoin, and both cancelling and confirming the explicit local-only discard. A separate signed-in teacher Chromium scenario launches a session from the class Learning Management page and exercises PIN display, start, pause/resume, advance and end controls. The workflow uses synthetic signed sessions and disposable PostgreSQL; the temporary answer outage is simulated with HTTP 503. It does not represent physical devices, actual offline radio/network loss, screen-reader acceptance, or the real Upstash/Vercel/Neon production path.

## Remaining work before actual classes

The following parts of the development foundation are implemented: teacher host controls and session restoration, owner-only PIN rotation, joined/connected counters, 100-row host roster paging, all nine objective student answer controls, IndexedDB retry with participant-scoped storage, synthetic authenticated HTTP lifecycle coverage, and disposable-PostgreSQL concurrency/SSE/outbox tests. They are not substitutes for the operational and in-browser checks below.

- **Live realtime provider proof:** no live Upstash account has been connected. Test cross-Vercel-instance publish/subscribe, reconnect and missed-hint recovery, provider outage, outbox retry/dead-letter behavior, concurrent classroom streams, latency, request/command quotas, and realistic class peak size. Production activation fails closed without a valid server-only HTTPS URL and token.
- **Outbox operations:** the protected `CRON_SECRET` drain endpoint, bounded retry/dead-letter handling, and named 15-minute Vercel Schedule are configured in this draft. The school administrator workspace links to `/manage/live-quiz-operations`; Tenant Managers and same-school administrators can inspect school-scoped queue health and up to 20 dead letters, then request a guarded/audited requeue. The schedule is not active until an approved deployment registers it. Live Upstash delivery and cross-instance recovery remain unverified.
- **Session lifecycle housekeeping:** owners can restore, complete or cancel sessions. The protected 15-minute maintenance task moves `WAITING`, `IN_PROGRESS`, or `PAUSED` sessions with no session-row update for 24 hours to `CANCELLED`. It records a sequenced `SESSION_CANCELLED` event and optional outbox wake-up in the same transaction; participant, answer, event, and audit history is retained. Each scheduled invocation processes at most five sessions. Stale participant-row cleanup and age-based data deletion remain separate, disabled tasks.
- **Real-device and accessibility validation:** complete physical-device teacher/student checks with real authenticated accounts on desktop, tablet and mobile, including actual network/offline recovery, shared-device account switching, keyboard-only controls, screen readers, focus order and orientation changes. CI now renders both the student and teacher interfaces in Chromium, but it uses synthetic signed sessions and a simulated HTTP 503; it does not prove physical-device or assistive-technology behavior.
- **Class-size validation:** the server now caps active participants at 90 and the disposable authenticated HTTP test verifies 90 joins plus rejection of a 91st enrolled account. This is a safety ceiling based on the current test envelope, not a Production capacity certification. Exercise the intended peak class with the actual realtime provider and a safety margin, then measure PostgreSQL query volume, Neon compute, Vercel function duration/concurrency, reconnect behavior and provider consumption before approving a classroom pilot.
- **Optional grade workflow:** a teacher-reviewed import of correctness-only results into an existing assessment item is not implemented. It remains optional and must require explicit confirmation; Live Quiz points are not grades and are never imported automatically.

**Release rule:** keep the runtime and UI flags disabled until the exact PR head passes all required regression, type-check, Prisma, lint, build, security, HTTP and PostgreSQL checks; the live provider and realistic load pass; and the rendered/accessibility review is complete. Merge, the Neon migration, secret/environment setup, feature activation and Production deployment are separate approval gates. No production migration or deployment is part of this development task.

## PostgreSQL integration checks

The dedicated GitHub Actions workflow .github/workflows/live-quiz-postgres-integration.yml starts a disposable PostgreSQL 16 service named saga_live_quiz_ci. It creates only the parent-table primary keys needed by the proposed Live Quiz migration, applies that migration to this throwaway database, and runs the Live Quiz persistence/concurrency suites. It does not connect to Neon or apply the migration to a shared database.

The suite checks:
- School-scoped session reads and participant/session ownership boundaries.
- Concurrent device joins resolving to one participant per student/session.
- Session-row locking serializing concurrent answer receipts and event sequence increments.
- Same-key retries returning the original receipt, and different-key duplicate answers being rejected.
- Atomic participant counter updates and ordered, cursor-paginated event replay.
- Fifty concurrent SSE readers distributed across four sessions and two schools; each reader observes only its own session sequence transition, with tenant-scoped polling, cancellation and reconnect from the latest durable cursor.
- Transactional outbox claims using PostgreSQL locking, exclusive worker claims, safe retry scheduling and idempotent acknowledgement.

These checks exercise the database migration and production SSE stream factory on disposable PostgreSQL. They do not prove live Upstash fan-out, real Vercel instance distribution, real-account browser behavior, class-size capacity, or accessibility.

## Verification required before release

Run the Live Quiz tests, authenticated teacher/student HTTP lifecycle tests, PostgreSQL concurrency/SSE/outbox integration, full type-check, Prisma validation, ESLint, full application build, dependency security, secret scan, and existing regression suites on the exact PR head. The new HTTP suite exercises all supported objective formats, PIN rotation, pagination, tenant/enrollment denial, idempotency, student privacy, host controls, paused-session rejoin with stable participant identity, leave-after-unenrollment, cron authorization, and gradebook isolation. The database migration must be reviewed against disposable CI PostgreSQL only and must not be applied to Neon or Production during this development phase. Remaining class-readiness gates are real Upstash provider verification and load/quota measurement, authenticated real-browser/device tests, screen-reader/keyboard/mobile acceptance, representative class-size load tests, operator alerting/dead-letter recovery, and review of the 24-hour inactivity policy, participant retention, and stale-session monitoring before enabling any runtime flag.


## Mainline restack — 20 December 2026

The original PR branch diverged from current main and must not be merged wholesale. This branch was recreated from current main and carries only Live Quiz implementation files and additive schema/UI integration. The foundation migration is a new, unexecuted proposal; runtime and UI flags remain disabled. No Production database, provider credentials, release version, or Vercel deployment was changed.


## Outbox retries, retention maintenance and operator checks

- Every committed session event attempts a small, bounded outbox drain immediately after the database transaction. The durable PostgreSQL event history remains authoritative if the Pub/Sub provider is unavailable.
- The protected GET /api/cron/live-quiz-outbox endpoint performs the scheduled retry/dead-letter pass and removes only already-published outbox rows older than seven days, capped at 500 rows per invocation. It does not delete quiz sessions, answers, participant records, or event history.
- vercel.json registers this endpoint as a Vercel Schedule every 15 minutes, using GET. On the Hobby plan this is the minimum supported schedule interval; the cadence is sufficient for retry/retention maintenance, not for classroom message delivery. Provider wake-ups are still attempted immediately by the event-writing routes, and authenticated replay remains the recovery path.
- Set a strong Production CRON_SECRET before the deployment that registers the schedule. Vercel sends it as Authorization: Bearer ..., and the route rejects missing or incorrect credentials. Do not expose the secret in browser code, URLs, logs, or repository content.
- After the schedule is registered, verify its first run in Vercel Schedules and inspect the returned published, retried, deadLettered, cleaned, and deadLetterCount values. Treat repeated retry/dead-letter growth as a provider-health issue. Do not enable the Live Quiz runtime until one authenticated provider publish/subscribe round-trip and a controlled outage/recovery test have succeeded.
- The 15-minute schedule runs at most 2,880 times in a 30-day month, below the current Vercel Hobby allowance of 5,000 schedule runs/month. Check the plan allowance before a future cadence change.


## School operations and recovery

For a deployment checklist, operator duties, classroom procedure, incident response and kill-switch steps, follow the [Classroom Pilot Runbook](./CLASSROOM-PILOT-RUNBOOK.md).

- The school administrator workspace links to `/manage/live-quiz-operations`. Tenant managers and a school administrator for the current school can open it; ordinary teachers, students, demo accounts and cross-school administrators cannot.
- The page reports pending/due/retry/expired-lease/dead-letter counts, published wake-ups in the last 24 hours, and an explicit health state. It shows only the current school's sessions created within the last 30 days and at most 20 dead-letter records; it does not return student names or answer data.
- Health is `CRITICAL` when dead-letter notifications exist, `ATTENTION` when worker claims expire or the oldest pending item is at least two minutes old, `DISABLED` when the server runtime kill switch is off, `BLOCKED` when the runtime is on but provider configuration is absent, and `CONFIGURED_UNVERIFIED` when runtime/provider variables exist but actual provider reachability, cross-instance delivery and outage recovery have not been verified. Credential presence is never treated as provider health.
- Requeue is rate-limited, locks and re-checks the school-scoped dead-letter row, resets only its retry/lease state, records `LIVE_QUIZ_OUTBOX_REQUEUED` in the existing audit log, and does not trigger the global worker from a school-scoped admin request; delivery is left to the normal event-triggered or scheduled worker. It never changes session event history or student answer/grade data. The endpoint refuses all requeue requests until both the server runtime flag and valid shared Upstash configuration are present.
- The Vercel scheduled maintenance path also honors the server runtime kill switch: when disabled, it performs no provider dispatch, but continues bounded published-row retention and queue-count reporting. The Schedule itself is only registered in this development branch until a separately approved Production deployment.
