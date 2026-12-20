# SAGA Live Quiz — Classroom Pilot Runbook

**Status:** Prepared for review; not an approval to deploy or activate Live Quiz.  
**Active development:** Draft PR #336 — https://github.com/engrken/mysaga/pull/336  
**Production runtime:** Keep `SAGA_LIVE_QUIZ_ENABLED=false` and `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED=false` until every go/no-go gate below is signed off.

## 1. Go/no-go checklist

Do not schedule a real class until every required gate is evidenced:

- [ ] The exact PR head has passed every required workflow triggered by the changed paths: Live Quiz authenticated HTTP E2E (including the disposable Chromium student/teacher browser smoke), Live Quiz PostgreSQL integration, database schema/migration validation, SAGA application regression (tests, TypeScript, ESLint and Next.js production compile), Class Messenger validation, Google Chat/Drive integration validation where affected, dependency security and secret scan. Confirm the exact-head commit SHA and every run result; do not rely on an earlier source/test head.
- [ ] The additive migration has been reviewed against the current Production migration history, its checksum has been checked, and a recoverable Neon Production restore point has been verified. No one should apply the draft migration as an experiment on Production.
- [ ] The real Upstash REST URL/token have been provisioned in the owner-controlled account and stored only as server-side Production variables. A real publish/subscribe test has passed across independent application instances.
- [ ] A controlled provider outage, student reconnect, durable event replay and provider recovery test has passed. Configuration presence by itself is not proof of provider health.
- [ ] Production `SAGA_LIVE_QUIZ_JOIN_CODE_SECRET` is a high-entropy secret of at least 32 bytes; `CRON_SECRET` is strong and configured. Neither secret is exposed to client bundles, URLs or logs.
- [ ] The Vercel Function ↔ Neon region/latency path has been measured and accepted. The current deployment uses Vercel `iad1` while Neon Production is in Singapore. Hobby permits one Function region; changing it affects the full SAGA Portal and needs a separate decision.
- [ ] The Chromium CI student journey has passed at desktop, tablet and mobile viewport sizes, and the teacher host controls have passed the authenticated desktop browser smoke. Separately, signed-in, non-demo teacher and student tests must pass on physical devices, including real offline/reconnect, background/resume, slow network, orientation changes, keyboard-only navigation, focus order and screen-reader checks. The CI's simulated HTTP 503 is not proof of real offline-mode behavior.
- [ ] The server-enforced 90-participant ceiling and rejection of participant 91 pass the disposable authenticated HTTP test. A representative 50–90 participant load test must also pass using the real provider path. Record join bursts, answer bursts, heartbeat/poll volume, reconnects, leaderboard traffic, Neon CU-hours and Vercel usage. Do not advertise or permit a larger class than the tested limit.
- [ ] The bounded request-body protections are covered by CI: 1 KB for PIN join and host control, 4 KB for session creation settings, and 16 KB for answer submissions. Oversized command bodies must be rejected before any session state or event sequence is changed.
- [ ] A school administrator has verified the outbox health page, dead-letter visibility and audited requeue procedure. A responsible operator is assigned for the classroom window.
- [ ] The school has documented the intended retention and disposal period for Live Quiz session, participant, answer and event-history records. These records currently have no age-based automatic deletion rule; only published outbox notifications are cleaned after seven days.
- [ ] The teacher has a tested fallback plan and the school has approved the pilot/rollback/support process.

## 2. Deployment and activation sequence

1. Review and approve PR #336 as a current-main change. Do not use legacy PR #224; it is superseded and divergent.
2. Preserve the current Production release as the rollback reference. Verify the Neon restore point and migration checksum before any schema operation.
3. Apply the reviewed additive Prisma migration through the normal guarded Production migration procedure. Do not use `db push`, a preview branch, or a shared-database seed as a substitute.
4. Deploy the approved main commit once. Confirm the new schedule appears in Vercel for `GET /api/cron/live-quiz-outbox`. The code-level schedule is not active until this deployment exists.
5. Keep both Live Quiz flags false while testing credentials and operations. Verify the first scheduled maintenance execution and its bounded counters in Vercel logs.
6. Run the real provider and signed-account smoke tests while the classroom UI remains off, using an approved controlled test window. Do not enable the feature based only on CI or env-variable presence.
7. Enable the server runtime and student/teacher UI flags only after the owner has signed off every gate. Use one controlled pilot and the tested participant cap.

## 3. Environment-variable handling

| Variable | Purpose | Required handling |
|---|---|---|
| `SAGA_LIVE_QUIZ_ENABLED` | Server-side kill switch | Keep false until full approval |
| `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED` | Teacher/student interactive UI | Keep false until full approval |
| `SAGA_LIVE_QUIZ_JOIN_CODE_SECRET` | HMAC digest for PINs | Server-only, high entropy, at least 32 bytes |
| `UPSTASH_REDIS_REST_URL` | Shared notification provider endpoint | Server-only HTTPS URL |
| `UPSTASH_REDIS_REST_TOKEN` | Provider authentication | Server-only secret; never log or expose |
| `CRON_SECRET` | Authorizes scheduled maintenance | Server-only; Vercel sends Bearer authorization |

Do not paste secret values into GitHub issues, PRs, chat, screenshots, browser storage or the runbook. The teacher's one-time six-digit PIN is shown once and is not recoverable from the server; a teacher can rotate it, which invalidates the prior PIN.

## 4. Student device and local retry-copy handling

Live Quiz may store an unconfirmed answer in the browser profile's IndexedDB so the student can retry after a temporary connection failure. The copy remains until SAGA confirms it or the student explicitly discards it. It is local browser storage, not an application-encrypted vault; anyone with access to the same unlocked browser profile/device may be able to inspect it. Students should use a trusted personal device/profile, sign out on shared devices, and avoid leaving the browser profile unlocked. Clearing site data or losing access to the browser profile can remove unconfirmed copies. The two-step discard control deletes only the current student's current-session local retry copies; it cannot retract a server receipt or a request already in flight.

## 4. Teacher preparation and session operation

Before class:
- Use an LMS Quiz that is published, open, and contains at least one supported auto-graded item. Supported: Single Choice, Multiple Choice, True/False, Fill in the Blanks, Matching, Ordering, Image Choice, Image Marking and Range Slider. Short Answer and Essay remain in the regular LMS Quiz and are not accepted in Live Quiz.
- For a non-practice quiz, verify the class grade record is still in Draft. Session creation intentionally rejects locked/submitted/verified graded class records.
- Rehearse once with a teacher test account and student test account. Confirm the teacher can restore the active host panel after refresh, rotate a PIN, and control start/pause/resume/advance/end.
- Confirm the tested device/browser, network, and participant-count limit. Share only the current PIN with the intended class.

During class:
- The teacher hosts from the class LMS quiz. Students join with the six-digit PIN using their enrolled school accounts.
- Confirm joined/connected counts before starting. The host sees names; students see anonymized peer labels and their own separate rank.
- Live Quiz points and speed bonuses are game-only. They do not create LMS attempts/responses or automatically change academic grades.
- Ask students to keep the browser tab open during the session. IndexedDB retains a queued answer on the device until SAGA confirms it, but a completely offline device cannot receive the next question or live state.
- The server receipt time is authoritative. Short interruptions may fit within the configured grace period; a long outage can still result in a late answer. Do not promise that offline answers are guaranteed to count.

## 5. Monitoring and recovery

- Open `/manage/live-quiz-operations` as the school administrator. It shows only that school's sessions from the last 30 days and up to 20 recent dead letters; it does not show student answer content.
- `CRITICAL` means dead-lettered notifications exist. `ATTENTION` means a worker lease expired or the oldest unpublished item is at least two minutes old. `DISABLED` and `BLOCKED` mean the runtime/provider gates are not ready. `CONFIGURED_UNVERIFIED` means the variable entries exist, but real delivery/recovery has not been proven.
- Inspect Vercel scheduled maintenance output: published, retried, dead-lettered and cleaned counts. Investigate growing retry/dead-letter counts rather than repeatedly requeueing.
- Requeue only after the provider problem is understood and the runtime/provider gates are deliberately enabled. Requeue is school-scoped, rate-limited, row-locked and audited; it resets only that notification's retry state. It does not change quiz answers or event history. The request does not invoke the global worker; a normal event-triggered or scheduled worker performs delivery afterward, avoiding a cross-school side effect.
- PostgreSQL event history is the authoritative replay source. Pub/Sub is a wake-up hint, not the source of truth. If wake-up delivery is unavailable, clients must reconnect and replay using the sequence cursor.
- Keep a minimal incident record: time, session ID, event sequence, health status, Vercel request/log reference and action taken. Do not copy student names, answers, PINs or secrets into incident notes.

## 6. Kill switch and rollback

If a serious issue occurs:
1. Set `SAGA_LIVE_QUIZ_ENABLED=false` to stop new API operations and provider dispatch. Set `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED=false` to hide the interactive entry points.
2. Verify the Production environment change is applied and the client/API gates return the disabled response. Do not rely on a UI-only switch.
3. Stop the classroom activity using the school incident procedure and move to the teacher's normal LMS Quiz/classroom fallback.
4. Preserve the database, session events, answer receipts and audit entries for investigation. Do not delete Live Quiz rows or roll back the migration as an emergency first response.
5. Keep the schedule protected by `CRON_SECRET`; with the server runtime disabled, the scheduled task must not publish provider notifications. It may continue bounded retention and health counting.
6. Re-enable only after root cause, recovery test, support communication and a new owner approval.

## 7. Data retention and cleanup boundaries

The scheduled maintenance path removes only already-published outbox notification rows older than seven days, with a maximum of 500 rows per invocation. Separately, it moves at most five `WAITING`, `IN_PROGRESS`, or `PAUSED` sessions to `CANCELLED` when the session row has not been updated for 24 hours. The expiry transaction appends a `SESSION_CANCELLED` event and optional outbox wake-up; it does not delete sessions, participants, answers, event history or audit records. Live Quiz records still have no age-based automatic deletion rule. The participating school must document an approved retention/disposal period and an authorized deletion procedure before the pilot. Do not shorten the 24-hour inactivity window without classroom evidence and a reviewed change.
