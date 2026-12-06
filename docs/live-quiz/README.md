# SAGA Live Quiz — Development Foundation

**Status:** Foundation only · not production-ready · no deployment performed  
**Branch:** `feature/live-quiz-foundation-20261206`

## Purpose

Add a Kahoot-style, teacher-hosted synchronous quiz mode to the existing SAGA Learning Management feature. Live Quiz reuses the existing `LmsQuiz` and `LmsQuizQuestion` bank. It must not create a second question bank or bypass SAGA's existing assessment and gradebook rules.

This branch establishes domain contracts, persistence structures, offline answer-queue utilities, state-transition rules, test coverage, and feature-flagged teaser surfaces. It does **not** implement a working WebSocket host, PIN join endpoint, live quiz controller, or production-ready session workflow.

## Non-negotiable release boundaries

- Do not merge this branch or deploy it to Preview or Production as part of this work.
- `NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER` defaults to `false`.
- `SAGA_LIVE_QUIZ_ENABLED` defaults to `false`.
- The teaser has no join, host, or start action. It is informational only.
- No Vercel environment variables, domains, project settings, Neon branches, or databases were changed.
- The Prisma migration is committed for review only. It has not been applied to any database.
- Keep the existing package/footer release version unchanged until an approved release is prepared.

## Existing SAGA integration points

- Teacher class workspace: `TeacherActivities` in `src/components/ClassActivities.tsx`.
- Student class-learning view: `LmsStudentActivities` in `src/components/lms/LmsStudentActivities.tsx`.
- Existing quiz definitions: `LmsQuiz` and `LmsQuizQuestion`.
- Existing individual graded attempts and responses: `LmsQuizAttempt` and `LmsQuizResponse`.
- Existing quiz grading: `src/lib/lms-quiz-engine.ts`.

The Live Quiz tables are a separate session/game layer. Academic grading remains in the existing assessment workflow. Live game points, response speed, streaks, and leaderboard position must never be written as academic grade points.

## Intended modes

1. **Live Standard** — synchronized host-led classroom play where normal connectivity is expected.
2. **Live Resilient** — same live session with local answer queuing, automatic reconnection, event replay, and an explicit synchronization state.
3. **Self-Paced** — continue using the existing SAGA LMS quiz attempt workflow. It is not a live-session variant.

Live Resilient is the intended default for new live sessions. A fully offline device cannot receive new questions or current session state; local storage protects only the answer already visible/selected on the device until the connection returns.

## Proposed runtime architecture

- **Next.js / Vercel:** authenticated session and quiz APIs, host/student screens, and the real-time transport endpoint.
- **Neon PostgreSQL:** durable session state, participant identity, answer receipts, and ordered replay events.
- **Realtime adapter:** a provider-neutral interface. The first implementation can evaluate Vercel WebSocket support with a shared Pub/Sub service (for example Redis/Upstash) so participants connected to different function instances observe the same room state. Do not store room presence only in one function's memory.
- **Browser IndexedDB:** pending answer outbox for transient connectivity loss. No answer is considered server-confirmed until the server returns an idempotent receipt.

The provider choice, quotas, regional placement, message-size limits, connection lifetime, and cost must be verified before production implementation. The adapter should make transport replacement possible without changing quiz grading or the client event contract.

## Session and event rules

- Generate a cryptographically random six-digit join PIN; persist only a one-way hash of the PIN. Apply rate limits to PIN lookup and join attempts.
- Scope every session to the quiz, class, school/tenant, and authenticated teacher who owns the class.
- Student membership must be verified against the class enrollment. Never trust a submitted school ID, student ID, role, score, or client timestamp.
- Snapshot quiz questions and settings at session creation so later edits cannot mutate an active session.
- The snapshot may contain correct-answer keys and must remain server-only. Student question events must be built from a sanitized projection, never by serializing the private snapshot.
- Persist a monotonically increasing event sequence per session. On reconnect, the client requests a snapshot and/or events after its last acknowledged sequence.
- Persist answer receipts with an idempotency key. A retry must not create a second answer or award points twice.
- The initial model permits one final answer per participant/question; if answer revisions are later desired, define an explicit revision policy and audit history first.
- Use the server receipt time to decide deadline eligibility. Client time is diagnostic only and must never prove that an answer arrived before the deadline.
- During a configured grace period, answers received after the ordinary deadline may be accepted as `ACCEPTED_GRACE`; they receive no speed bonus. After the grace period, record or reject them as late according to the final audit policy.
- Teacher pause/resume and class-wide incident recovery must be explicit state transitions, not client-side timer changes.

## Intermittent-connectivity requirements

1. Save a selected answer to IndexedDB immediately, before network submission.
2. Send the answer with a unique idempotency key.
3. Show **Saved on this device — waiting to sync** until the server confirms receipt.
4. Retry with backoff and flush the queue after reconnect.
5. Fetch missed session events using the last acknowledged sequence.
6. Resolve duplicate retries to the original answer receipt.
7. Clear local queued answers after confirmed synchronization, session completion, logout, and a defined retention timeout.
8. Never imply that a locally queued answer is already included in the teacher's results.
9. If the student reconnects after a grace period, preserve the local answer for an explicit teacher review/reopen flow; do not silently add it to the speed leaderboard.
10. If the student is fully offline, preserve the current screen and selected answer but explain that future questions cannot arrive until connectivity returns.

## Persistence foundation

The proposed migration adds:

- `LmsLiveQuizSession`: quiz/class tenant context, hashed join PIN, state, timing, and private question/settings snapshots.
- `LmsLiveQuizParticipant`: authenticated student membership, presence timestamps, last acknowledged event sequence, and separate game totals.
- `LmsLiveQuizAnswer`: idempotent answer receipt, server receive time, grace status, and game points.
- `LmsLiveQuizEvent`: ordered replay events. Its payload must contain only fields safe for the intended recipient.

The database schema alone does not enforce all tenant and participant/session invariants. The future service layer must verify them inside transactions.

## Scoring and gradebook separation

- Correctness-based live game points are separate from gradebook raw scores.
- Speed bonuses are optional and disabled for grace-period answers.
- Leaderboard totals are game-only.
- A teacher may explicitly export/import finalized correctness-based results to an existing assessment item after review.
- Never auto-create assessment items, auto-submit grades, or update Record Scores merely because a live session ends.
- Never import speed points, streak bonuses, team bonuses, or podium placements as academic scores.

## Teaser behavior

The shared `LiveQuizTeaser` component appears in both teacher and student Learning Management views only when `NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER=true`. It says the feature is in development and has no interactive action. The runtime flag remains server-only and independently defaults off. Enabling the teaser must not enable live-session APIs.

## Implementation phases after foundation review

1. Review contracts, data model, tenant boundaries, and migration.
2. Build host session lifecycle and PIN rate limiting.
3. Build authenticated student join and lobby presence.
4. Add WebSocket transport adapter, durable event sequence, snapshots, and replay.
5. Add answer receipt transactions, server-side deadline/grace logic, and duplicate protection.
6. Add IndexedDB outbox, reconnection/backoff, queue expiry, and visible receipt states.
7. Add game leaderboard and class statistics, keeping them separate from gradebook points.
8. Add explicit teacher review and optional assessment import.
9. Perform multi-tenant security, accessibility, load, reconnect, browser-storage, and data-retention tests.
10. Only after approval, prepare a separate deployment PR and release plan.

## Validation in this branch

Run:

```sh
npm run test:live-quiz
npm run type-check
npm run lint
```

The branch's automated tests cover the deterministic state-transition/deadline helpers, flag defaults, model/migration contracts, and teaser integration. They do not prove end-to-end WebSocket or multi-device behavior; that requires the later runtime phase.


## Additional engine primitives committed

- HMAC-protected six-digit join PIN generation and constant-time digest verification. The plaintext PIN is shown to the host once; the database stores only its HMAC digest. The HMAC key is server-only and must be at least 32 random bytes.
- Deterministic game-only scoring. Correctness points and optional speed bonuses remain separate from SAGA academic grades. Grace-period answers can receive correctness points but never speed bonuses; late-rejected or incorrect responses receive zero game points.
- These are isolated primitives, not session APIs. PIN rate limits, transactional unique-code collision handling, authorization, and durable event persistence must be implemented in the service/API layer before use.


## First server-side session endpoints (runtime remains gated)

- `POST /api/lms/quizzes/:id/live-sessions` creates a teacher-owned session from a published LMS quiz, takes a private question/settings snapshot, emits a durable `SESSION_CREATED` event, and returns the PIN once to the host. It limits each teacher to three active sessions and retries unique-PIN collisions.
- `POST /api/lms/live-quiz/join` authenticates the student, validates the PIN, applies network and identity rate limits, verifies the student's school and enrollment, upserts their participant record, and records join/reconnect events.
- The student join response uses the existing LMS student-question serializer; the raw answer-key snapshot is never returned to the browser.
- Both endpoints require `SAGA_LIVE_QUIZ_ENABLED=true`. This flag remains false in Production, and no endpoints are active there.
- Real-time transport, host controls, question advancement/closing, answer receipts, replay, timer coordination, and end-to-end reconnect coverage are still pending.
