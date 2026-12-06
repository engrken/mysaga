# SAGA Live Quiz — Development Engine

**Status:** Development-only interactive host/player UI and APIs · runtime disabled · no deployment performed  
**Development branch:** `feature/live-quiz-engine-clean-20261206`  
**Release version:** `0.40.0-beta.1` (unchanged from the Production teaser)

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
- Lets a teacher restore active session controls after a page refresh; the one-time PIN is retained only in that browser tab's session storage and is never recoverable from the server.
- Adds separate session, participant, answer receipt, and ordered event tables in a proposed migration.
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

## Development API surface

| Method and path | Purpose |
|---|---|
| `POST /api/lms/quizzes/:id/live-sessions` | Teacher creates a session from a published LMS quiz and receives the six-digit PIN once |
| `GET /api/lms/quizzes/:id/live-sessions` | Authenticated owner restores the active session without reissuing the one-time PIN |
| `POST /api/lms/live-quiz/join` | Enrolled student joins using the PIN |
| `POST /api/lms/live-quiz/sessions/:sessionId/control` | Host starts, pauses, resumes, advances, completes, or cancels a session |
| `POST /api/lms/live-quiz/sessions/:sessionId/answers` | Student submits an idempotent answer receipt |
| `GET /api/lms/live-quiz/sessions/:sessionId/events?after=:sequence` | Authenticated durable replay, or a short-lived SSE sequence notification stream when the `Accept` header requests `text/event-stream` |
| `POST /api/lms/live-quiz/sessions/:sessionId/heartbeat` | Enrolled student refreshes presence; stale reconnects are recorded in the event log |\n| `POST /api/lms/live-quiz/sessions/:sessionId/leave` | Student marks the participant as left and updates lobby counts |
| `GET /api/lms/live-quiz/sessions/:sessionId/leaderboard` | Host sees names; students see anonymized peers and their own rank, using game points only |\n| `GET /api/lms/live-quiz/sessions/:sessionId/leaderboard` | Host sees named game leaderboard; students see anonymized peers and their own rank |

Every route above requires `SAGA_LIVE_QUIZ_ENABLED=true`. The flag defaults to false in the example environment and remains false in Production. The student/teacher client UI has a separate public gate, `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED`, which also defaults to false.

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

The development-only teacher launcher and student PIN player are integrated into the teacher Class Learning list and student Lessons and Quizzes workspace. They are gated by the public `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED` flag, which defaults to false. The server-side `SAGA_LIVE_QUIZ_ENABLED` gate is independently required. The teacher can create a session, share the one-time PIN, and start, pause, resume, advance, complete, or cancel. The host panel shows a named game leaderboard and connected counts. Students can join with a PIN, answer supported choice questions, and view an anonymized class leaderboard with their own rank. The client stores selected answers in IndexedDB before sending them, retries with the same idempotency key, and uses a short-lived Server-Sent Events (SSE) connection for event-sequence and session-state notifications, then retrieves actual allowlisted events through the authenticated JSON replay endpoint. The stream rotates after about 22 seconds and reconnects using `Last-Event-ID`; a 15-second JSON replay fallback remains active when streaming is unavailable. The stream carries no question, answer, or identity payload. This first transport still polls the durable database event sequence from the server; it is not a shared Pub/Sub service or a WebSocket. Keep both gates disabled in Production until a shared push transport decision, load/quota, and full-device testing are complete.

## Not yet implemented

The current engine and player UI are not yet a complete Kahoot-like product. The next work still includes:

- Expanded teacher host dashboard with full participant list, individual connection/presence detail, and leaderboard presentation.
- Expanded student answer controls for the remaining LMS question types and richer connection-quality / retry guidance.
- A true shared Pub/Sub or database push notification provider for lower-latency event delivery across Vercel instances. The current short-lived SSE bridge detects changes by polling the durable database sequence; it improves client delivery/reconnect behavior but does not remove database polling or provide push fan-out.
- Automatic finalization/expiry of abandoned sessions. Stale browsers are excluded from the connected count after 45 seconds; their persisted participant rows remain until the student leaves or a future cleanup flow runs.
- Full leaderboard beyond the first 100 ranked entries in the host view, and richer student leaderboard paging.
- Authenticated HTTP/API end-to-end tests with real teacher/student authorization and enrollment fixtures; real multi-browser/device testing, load/quota testing, and accessibility/mobile checks. The disposable PostgreSQL suite now covers the foundational persistence constraints and lock/sequence races, but it does not replace those higher-level tests.
- Optional teacher-reviewed import to an existing assessment item, with correctness-only values and explicit confirmation. No automatic grade import.

## PostgreSQL integration checks

The dedicated GitHub Actions workflow `.github/workflows/live-quiz-postgres-integration.yml` starts a disposable PostgreSQL 16 service named `saga_live_quiz_ci`. It creates only the parent-table primary keys needed by the proposed Live Quiz migration, applies that migration to this throwaway database, and runs `npm run test:live-quiz-postgres`.

The database suite checks:
- School-scoped session reads and participant/session ownership boundaries
- Concurrent device joins resolving to one participant per student/session
- Session-row locking serializing concurrent answer receipts and event sequence increments
- Same-key retries returning the original receipt, and different-key duplicate answers being rejected
- Atomic participant counter updates and ordered, cursor-paginated event replay
- Twelve concurrent SSE clients observing the same database sequence transition, scoped session polling across tenants, stream cancellation, and reconnect snapshots from the latest durable cursor

This now includes a PostgreSQL-backed exercise of the production SSE stream factory with twelve simultaneous client streams. It verifies that all connected clients observe a durable sequence advance, that a foreign school's session is not visible through the tenant-scoped store, that the SSE payload carries only a sequence/session snapshot, that clients can cancel streams, and that a reconnect receives the latest durable sequence. It is still not a full authenticated HTTP end-to-end suite: route authentication, real teacher/student sessions, browser execution, broad load/quota testing, and accessibility/mobile checks remain required. The suite uses only the disposable CI PostgreSQL service; it does not connect to Neon or apply the migration to a shared database.

## Verification required before release

Run the Live Quiz tests, full type-check, Prisma validation, ESLint, full application build, and existing regression suites on GitHub Actions. The database migration must be reviewed against a disposable CI database and must not be applied to Production during this development phase. Complete multi-tenant authorization, event-payload, idempotency, offline-retry, and multi-device tests before enabling any runtime flag.
