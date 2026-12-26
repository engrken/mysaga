const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("teacher session creation is runtime-gated, teacher-owned, and tenant-scoped", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(route, /isLiveQuizRuntimeEnabled\(\)/);
  assert.match(route, /canTeacherHostLiveQuizSession\(teacher, \{ schoolId: subject\.schoolId, hostTeacherId: subject\.teacherId \}\)/);
  assert.match(route, /digestLiveQuizJoinCode/);
  assert.match(route, /joinCodeHash/);
  assert.match(route, /eventType: "SESSION_CREATED"/);
  assert.doesNotMatch(route, /lmsQuizAttempt\.create|lmsQuizResponse\.create|assessment\.update/);
});

test("teacher PIN creation snapshots the question bank privately and returns only a one-time code", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  assert.match(route, /questionSnapshot: jsonValue\(input\.questionSnapshot\)/);
  assert.match(route, /!\("session" in created\)/);
  assert.match(route, /joinCode: created\.joinCode/);
  assert.match(route, /The database stores only the HMAC digest/);
  assert.match(route, /activeSessions >= 3/);
});

test("all eligible teachers and students have role-scoped access without an identity allowlist", () => {
  const access = read("src/lib/live-quiz/access-control.ts");
  const flags = read("src/lib/live-quiz/feature-flags.ts");
  const create = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  const join = read("src/app/api/lms/live-quiz/join/route.ts");
  assert.doesNotMatch(access, /SAGA_LIVE_QUIZ_PILOT_TEACHER_IDS|pilotTeacherAllowed|PILOT_NOT_ENABLED/);
  assert.doesNotMatch(create, /isLiveQuizPilotTeacherAllowed|invited pilot teachers/);
  assert.doesNotMatch(join, /isLiveQuizPilotTeacherAllowed|pilot participant limit/);
  assert.match(create, /canTeacherHostLiveQuizSession/);
  assert.match(join, /authorizeLiveQuizStudentSession/);
  assert.match(flags, /getLiveQuizMaxParticipants/);
  assert.match(join, /getLiveQuizMaxParticipants\(\)/);
  assert.match(join, /activeParticipantCount >= getLiveQuizMaxParticipants\(\)/);
});

test("student PIN join is rate-limited and verifies school plus class enrollment", () => {
  const route = read("src/app/api/lms/live-quiz/join/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /checkAuthThrottle/);
  assert.match(route, /live-quiz-join:network/);
  assert.match(route, /live-quiz-join:student:/);
  assert.doesNotMatch(route, /live-quiz-join-network/);
  assert.match(route, /schoolId: student\.schoolId/);
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /PARTICIPANT_JOINED/);
  assert.match(route, /PARTICIPANT_RECONNECTED/);
});

test("student join serializes only the LMS-safe question projection, never the private snapshot", () => {
  const route = read("src/app/api/lms/live-quiz/join/route.ts");
  assert.match(route, /buildStudentQuestionPayload\(question, undefined, false\)/);
  assert.doesNotMatch(route, /questionSnapshot:\s*session\.questionSnapshot/);
  assert.doesNotMatch(route, /return reply\(session\.questionSnapshot/);
  assert.match(route, /SAGA Live Quiz sessions are not enabled in this environment/);
});

test("Live Quiz runtime remains independently disabled in the example environment", () => {
  const env = read(".env.example");
  assert.match(env, /^SAGA_LIVE_QUIZ_ENABLED=false$/m);
  assert.match(env, /^NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER=false$/m);
  assert.match(env, /^NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED=false$/m);
});


test("host lifecycle controls are teacher-owned, runtime-gated, and emit sanitized question events", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts");
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(route, /isLiveQuizRuntimeEnabled\(\)/);
  assert.match(route, /schoolId: teacher\.schoolId,\s*hostTeacherId: teacher\.id/);
  assert.match(route, /FOR UPDATE/);
  assert.match(route, /SESSION_STARTED/);
  assert.match(route, /SESSION_PAUSED/);
  assert.match(route, /questionKey: pausedQuestion\.id/);
  assert.match(route, /SESSION_RESUMED/);
  assert.match(route, /questionKey: question\.id/);
  assert.match(route, /question: buildStudentQuestionPayload\(question, undefined, false\)/);
  assert.match(route, /SESSION_COMPLETED/);
  assert.match(route, /SESSION_CANCELLED/);
  assert.match(route, /QUESTION_OPENED/);
  assert.match(route, /buildStudentQuestionPayload\(question, undefined, false\)/);
  assert.doesNotMatch(route, /return reply\(session\.questionSnapshot/);
});

test("answer receipts are server-timed, idempotent, throttled, and isolated from academic grades", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /checkAuthThrottle/);
  assert.match(route, /serverReceivedAt = new Date\(\)/);
  assert.match(route, /classifyLiveQuizAnswerReceipt/);
  assert.match(route, /resolveLiveQuizAnswerTimeline/);
  assert.match(route, /SESSION_CANCELLED/);
  assert.match(route, /questionIndex,\s*acceptedCount/);
  assert.match(route, /questionDeadlineAt: timeline\.deadlineAt/);
  assert.match(route, /QUESTION_OPENED.*SESSION_PAUSED.*SESSION_RESUMED.*QUESTION_CLOSED.*SESSION_COMPLETED.*SESSION_CANCELLED/);
  assert.match(route, /resolveLiveQuizAnswerTimeline/);
  assert.match(route, /questionIndex > session\.currentQuestionIndex/);
  assert.doesNotMatch(route, /session\.status === "CANCELLED"/);
  assert.match(route, /The host may advance while this request waits for the session lock/);
  assert.match(route, /resolveLiveQuizAnswerTimeline/);
  assert.match(route, /The question timing history is unavailable/);
  assert.match(route, /Validate the submitted answer shape even when it is late/);
  assert.match(route, /gradeLmsQuestion\(question, parsed\.data\.answer, 0, false\)/);
  assert.match(route, /cause instanceof LmsQuizEngineError/);
  assert.match(route, /idempotencyKey/);
  assert.match(route, /participantId_questionKey/);
  assert.match(route, /const answerReceiptSequence = session\.eventSequence \+ 1/);
  assert.match(route, /eventSequence: answer\.eventSequence/);
  assert.match(route, /gradeLmsQuestion/);
  assert.match(route, /calculateLiveQuizGameScore/);
  assert.match(route, /timeline\.activeElapsedMs/);
  assert.match(route, /answerJson: jsonValue\(parsed\.data\.answer\)/);
  assert.match(route, /eventSequence: true/);
  assert.doesNotMatch(route, /lmsQuizAttempt\.create|lmsQuizResponse\.create|assessment\.update/);
});

test("event replay is cursor-based and enforces host or enrolled-participant access", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts");
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /activityEnrollmentIdentity/);
  assert.match(route, /sequence: \{ gt: after \}/);
  assert.match(route, /take: limit/);
  assert.doesNotMatch(route, /questionSnapshot|answerJson|correctOptionIds/);
});

test("live-session creation blocks manual-answer question types until instant grading is supported", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  assert.match(route, /isLiveQuizSupportedQuestionType\(question\.questionType\)/);
  assert.match(route, /Single Choice, Multiple Choice, True\/False, and Image Choice/);
});


test("interactive Live Quiz host and student components remain behind the independent public UI gate", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  const teacher = read("src/components/ClassActivities.tsx");
  const student = read("src/components/lms/LmsStudentActivities.tsx");
  assert.match(ui, /NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED !== "true"/);
  assert.match(ui, /queueLiveQuizAnswer\(pending\)/);
  assert.match(ui, /getPendingLiveQuizAnswers\(sessionId\)/);
  assert.match(ui, /acknowledgeLiveQuizAnswer\(item\.idempotencyKey\)/);
  assert.match(ui, /eventSequence/);
  assert.match(ui, /SAGA has not confirmed receipt yet/);
  assert.match(ui, /const isCurrentQuestion = currentQuestionId === item\.questionKey/);
  assert.match(ui, /const currentStillQueued = currentQuestionId/);
  assert.match(ui, /currentQuestionId, syncPending/);
  assert.match(ui, /function LiveQuizStudentPanelEnabled[\s\S]*?SESSION_RESUMED[\s\S]*?questionFromPayload\(payload\.question\) \?\? current\.currentQuestion/);
  assert.match(teacher, /LiveQuizHostLauncher quizId=\{activity\.quiz\.id\}/);
  assert.match(student, /LiveQuizStudentPanel disabled=\{readOnly \|\| busy\}/);
});


test("student heartbeat refreshes tenant-scoped participant presence and logs stale reconnects", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /isLiveQuizRuntimeEnabled\(\)/);
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /lastSeenAt: now/);
  assert.match(route, /PRESENCE_WINDOW_MS/);
  assert.match(route, /PARTICIPANT_RECONNECTED/);
  assert.match(route, /status: "CONNECTED"/);
});

test("host event replay reports total and fresh connected participant counts", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts");
  assert.match(route, /connectedParticipantCount/);
  assert.match(route, /lastSeenAt: \{ gte: presenceCutoff \}/);
  assert.match(route, /participantCount/);
  assert.match(route, /live-quiz-events:" \+ actorId,[\s\S]*?1800/);
});

test("student player sends bounded heartbeats while a session is active", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.match(ui, /\/heartbeat/);
  assert.match(ui, /sendHeartbeat, 15_000/);
  assert.match(ui, /window\.addEventListener\("online", sendHeartbeat\)/);
});


test("host recovery is teacher-owned, tenant-scoped, and does not reissue the one-time PIN", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  const getRoute = route.slice(route.indexOf("export async function GET"));
  assert.match(getRoute, /requireRole\("TEACHER"\)/);
  assert.match(getRoute, /schoolId: teacher\.schoolId,[\s\S]*?teacherId: teacher\.id/);
  assert.match(getRoute, /hostTeacherId: teacher\.id/);
  assert.ok(getRoute.includes('status: { in: ["WAITING", "IN_PROGRESS", "PAUSED", "COMPLETED", "CANCELLED"] }'));
  assert.match(getRoute, /buildStudentQuestionPayload\(current, undefined, false\)/);
  const response = getRoute.slice(getRoute.indexOf("return reply({"));
  assert.doesNotMatch(response, /joinCodeHash|joinCode:/);
});

test("host tab restores only a valid six-digit one-time PIN and keeps the UI flags independent", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.ok(ui.includes(String.raw`/^\d{6}$/.test(parsed.joinCode)`));
  assert.match(ui, /sessionStorage\.getItem\(hostStorageKey\)/);
  assert.match(ui, /sessionStorage\.setItem\(hostStorageKey/);
  assert.match(ui, /NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED !== "true"/);
});


test("answer timeline closes windows on early completion and cancellation events", () => {
  const state = read("src/lib/live-quiz/session-state.ts");
  const control = read("src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts");
  assert.match(state, /event\.eventType === "SESSION_COMPLETED" \|\| event\.eventType === "SESSION_CANCELLED"/);
  assert.match(control, /questionKey: completedQuestion\?\.id \?\? null/);
  assert.match(control, /questionKey: cancelledQuestion\?\.id \?\? null/);
});


test("answer submissions publish a sequenced leaderboard refresh without touching academic grades", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts");
  assert.match(route, /eventType: "ANSWER_COUNT"/);
  assert.match(route, /eventType: "LEADERBOARD_UPDATED"/);
  assert.match(route, /leaderboardEventSequence = answerReceiptSequence \+ 1/);
  assert.match(route, /eventSequence: answerReceiptSequence/);
  assert.doesNotMatch(route, /lmsQuizAttempt\.create|lmsQuizResponse\.create|assessment\.update/);
});

test("leaderboard is tenant- and participant-gated, uses game points, and hides peer identities from students", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts");
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /canTeacherHostLiveQuizSession\(teacher, \{/);
  assert.match(route, /hostTeacherId: session\.hostTeacherId/);
  assert.match(route, /activityEnrollmentIdentity\(student!\)/);
  assert.match(route, /participant\.student\.fullName/);
  assert.match(route, /"Player " \+ String\(index \+ 1\)/);
  assert.match(route, /gamePoints: "desc"/);
  assert.match(route, /selfRank/);
  assert.doesNotMatch(route, /scoreRaw|scorePercent|assessment|gradebook/);
});

test("host and student player render leaderboard with host names and anonymous student labels", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.match(ui, /\/leaderboard/);
  assert.match(ui, /Live Quiz leaderboard/);
  assert.match(ui, /Class leaderboard/);
  assert.match(ui, /Names hidden/);
  assert.match(ui, /Your rank:/);
  assert.match(ui, /Game points only/);
});


test("teachers can restore completed sessions to review feedback without an answer-key payload", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.ok(route.includes('status: { in: ["WAITING", "IN_PROGRESS", "PAUSED", "COMPLETED", "CANCELLED"] }'));
  assert.ok(route.includes("const isTerminalSession = session.status === \"COMPLETED\" || session.status === \"CANCELLED\""));
  assert.ok(route.includes("const currentQuestion = !isTerminalSession && current"));
  assert.ok(ui.includes("Finished Live Quiz session restored. You can review the class feedback."));
  assert.ok(ui.includes('<LiveQuizFeedbackSummary sessionId={session.id} />'));
});

test("existing students can recover an ended session for feedback without admitting new players", () => {
  const join = read("src/app/api/lms/live-quiz/join/route.ts");
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.ok(join.includes('status: { in: ["WAITING", "IN_PROGRESS", "PAUSED", "COMPLETED", "CANCELLED"] }'));
  assert.ok(join.includes('const isTerminal = session.status === "COMPLETED" || session.status === "CANCELLED"'));
  assert.ok(join.includes("if (isTerminal && !existing) return null"));
  assert.ok(join.includes("const participant = isTerminal ? existing : await"));
  assert.ok(join.includes("const wasDisconnected = !isTerminal &&"));
  assert.ok(ui.includes("STUDENT_LIVE_QUIZ_PIN_STORAGE_KEY"));
  assert.ok(ui.includes("setSavedStudentLiveQuizPin(joinCode)"));
  assert.ok(ui.includes("getStudentLiveQuizPinSnapshot"));
  assert.ok(ui.includes("subscribeToStudentLiveQuizPin"));
  assert.ok(ui.includes("window.sessionStorage.getItem(STUDENT_LIVE_QUIZ_PIN_STORAGE_KEY)"));
  assert.ok(ui.includes("setSavedStudentLiveQuizPin(null)"));
  assert.ok(ui.includes("if (activeSessionId && sessionIsActive && navigator.onLine)"));
  assert.ok(ui.includes('sessionIsActive ? "Leave session" : "Close session"'));
});

test("post-session feedback is role-scoped, bounded, persisted once per user, and grade-isolated", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts");
  const ui = read("src/components/lms/LiveQuizFeedbackForm.tsx");
  const summaryUi = read("src/components/lms/LiveQuizFeedbackSummary.tsx");
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261220000100_live_quiz_foundation/migration.sql");
  assert.ok(route.includes('requireRole("TEACHER")'));
  assert.ok(route.includes('requireRole("STUDENT")'));
  assert.ok(route.includes('session.status !== "COMPLETED"'));
  assert.ok(route.includes('participantAccess: "existing"'));
  assert.ok(!route.includes("isLiveQuizPilotTeacherAllowed"));
  assert.ok(route.includes("tx.lmsLiveQuizFeedback.upsert"));
  assert.ok(route.includes("export async function GET("));
  assert.ok(route.includes("tx.lmsLiveQuizFeedback.findMany"));
  assert.ok((route.match(/withSchoolPrincipalContextTransaction\(principal, async tx =>/g) ?? []).length >= 2);
  assert.ok(!route.includes("prisma."));
  assert.ok(route.includes('hostTeacherId: teacher.id'));
  assert.ok(route.includes('role: row.role === "STUDENT" ? "Student" : "Host"'));
  assert.ok(route.includes("responseCount"));
  assert.ok(route.includes(".max(1500)"));
  assert.ok(!route.includes("lmsQuizAttempt"));
  assert.ok(!route.includes("lmsQuizResponse"));
  assert.ok(!route.includes("scoreRaw"));
  assert.ok(ui.includes("Send feedback"));
  assert.ok(ui.includes("does not affect academic grades"));
  assert.ok(summaryUi.includes("View class feedback"));
  assert.ok(summaryUi.includes("Responses are shown without student names."));
  const clientUi = read("src/components/lms/LiveQuizClient.tsx");
  const hostUi = clientUi.slice(clientUi.indexOf("function LiveQuizHostLauncherEnabled"), clientUi.indexOf("export function LiveQuizStudentPanel"));
  const studentUi = clientUi.slice(clientUi.indexOf("function LiveQuizStudentPanelEnabled"));
  assert.equal((hostUi.match(/<LiveQuizFeedbackForm /g) ?? []).length, 1);
  assert.equal((hostUi.match(/<LiveQuizFeedbackSummary /g) ?? []).length, 1);
  assert.equal((studentUi.match(/<LiveQuizFeedbackForm /g) ?? []).length, 1);
  assert.ok(!studentUi.includes("LiveQuizFeedbackSummary"));
  assert.ok(schema.includes("model LmsLiveQuizFeedback"));
  assert.ok(migration.includes("LmsLiveQuizFeedback_sessionId_userId_key"));
});

test("student leave marks the participant LEFT and publishes fresh lobby counts", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/leave/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /isLiveQuizRuntimeEnabled\(\)/);
  assert.match(route, /student\.schoolId/);
  assert.match(route, /sessionId_studentId/);
  assert.match(route, /status: "LEFT"/);
  assert.match(route, /eventType: "PARTICIPANT_LEFT"/);
  assert.match(route, /connectedParticipantCount/);
});

test("student close action confirms leave when online and preserves local offline answer data", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.match(ui, /\/leave/);
  assert.match(ui, /Leave session/);
  assert.match(ui, /SAGA will mark this connection stale after 45 seconds/);
  assert.doesNotMatch(ui.slice(ui.indexOf("const leavePanel"), ui.indexOf("const isMultipleChoice")), /clearPendingLiveQuizAnswers/);
});


test("event replay serializes a public allowlist and strips private payload fields", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts");
  assert.match(route, /PUBLIC_EVENT_FIELDS/);
  assert.match(route, /projectPublicEventPayload/);
  assert.match(route, /projectStudentQuestion/);
  assert.match(route, /serializeLiveQuizEvent/);
  assert.match(route, /events\.flatMap\(event =>/);
  assert.doesNotMatch(route, /payload:\s*event\.payload/);
  assert.doesNotMatch(route, /answerJson|correctOptionIds|correctAnswer|joinCodeHash/);
  assert.match(route, /PARTICIPANT_LEFT/);
  assert.match(route, /LEADERBOARD_UPDATED/);
});


test("Live Quiz events, leaderboard, and feedback endpoints use verified school transactions", () => {
  const events = read("src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts");
  const leaderboard = read("src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts");
  const feedback = read("src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts");

  for (const [name, route] of [["events", events], ["leaderboard", leaderboard], ["feedback", feedback]]) {
    assert.match(route, /withSchoolPrincipalContextTransaction\(principal, async tx =>/ , name);
    assert.doesNotMatch(route, /\bprisma\./, name + " must not use root Prisma");
  }
  assert.match(events, /scopedTx\.lmsLiveQuizParticipant\.count/);
  assert.match(events, /scopedTx\.lmsLiveQuizSession\.findFirst/);
  assert.match(events, /tx\.lmsLiveQuizEvent\.findMany/);
  assert.match(leaderboard, /tx\.lmsLiveQuizParticipant\.findMany/);
  assert.match(leaderboard, /tx\.lmsLiveQuizParticipant\.count/);
  assert.match(feedback, /tx\.lmsLiveQuizFeedback\.upsert/);
  assert.match(feedback, /tx\.lmsLiveQuizFeedback\.findMany/);
});

test("Live Quiz event transport uses bounded SSE notifications with durable replay fallback", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts");
  const stream = read("src/lib/live-quiz/event-stream.ts");
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.match(route, /request\.headers\.get\("accept"\)\?\.includes\("text\/event-stream"\)/);
  assert.match(route, /request\.headers\.get\("last-event-id"\)/);
  assert.match(route, /export const maxDuration = 30/);
  assert.match(route, /pollMs: realtime\.configured \? 5_000 : 1_500/);
  assert.match(stream, /windowMs: 22_000/);
  assert.match(stream, /pollMs: 1_500/);
  assert.match(stream, /id: \$\{snapshot\.eventSequence\}/);
  assert.match(stream, /controller\.close\(\)/);
  assert.match(ui, /new EventSource/);
  assert.match(ui, /source\.onmessage/);
  assert.match(ui, /15_000/);
  assert.match(ui, /source\.close\(\)/);
  assert.match(ui, /source\?\.close\(\)/);
});

test("outbox scheduler delegates bearer-secret authorization to the Node server helper", () => {
  const route = read("src/app/api/cron/live-quiz-outbox/route.ts");
  const auth = read("src/lib/live-quiz/outbox-cron-auth.ts");
  const config = read("vercel.json");
  assert.match(route, /isAuthorizedLiveQuizOutboxRequest\(request\)/);
  assert.match(route, /return NextResponse\.json\(\{ error: "Unauthorized\." \}, \{ status: 401/);
  assert.match(route, /export const maxDuration = 10/);
  assert.match(route, /dispatchPendingLiveQuizOutboxFromCron\(25\)/);
  assert.match(auth, /process\.env\.CRON_SECRET/);
  assert.match(auth, /request\.headers\.get\("authorization"\)/);
  assert.match(auth, /Buffer\.byteLength/);
  assert.match(auth, /timingSafeEqual\(Buffer\.from\(supplied\), Buffer\.from\(expected\)\)/);
  assert.doesNotMatch(route, /NEXT_PUBLIC_/);
  assert.doesNotMatch(config, /live-quiz-outbox/);
});

test("outbox uses transactional enqueue, bounded retries, dead-letter protection, and published-only retention", () => {
  const outbox = read("src/lib/live-quiz/outbox.ts");
  const sql = read("src/lib/live-quiz/outbox-sql.ts");
  const dispatcher = read("src/lib/live-quiz/outbox-dispatcher.ts");
  assert.match(outbox, /tx: Prisma\.TransactionClient/);
  assert.match(outbox, /isUpstashLiveQuizTransportConfigured\(\)/);
  assert.match(outbox, /tx\.lmsLiveQuizOutbox\.create/);
  assert.match(outbox, /dispatchPendingLiveQuizOutboxForSchool/);
  assert.match(outbox, /withSchoolPrincipalContextTransaction/);
  assert.match(outbox, /dispatchPendingLiveQuizOutboxFromCron/);
  assert.match(outbox, /withLiveQuizOutboxWorkerContextTransaction/);
  assert.doesNotMatch(outbox, /prisma\.\$(?:query|execute)RawUnsafe/);
  assert.match(sql, /LIVE_QUIZ_OUTBOX_CLAIM_FOR_SCHOOL_SQL/);
  assert.match(sql, /LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_FOR_SCHOOL_SQL/);
  assert.match(sql, /LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_FOR_SCHOOL_SQL/);
  assert.match(sql, /FOR UPDATE SKIP LOCKED/);
  assert.match(sql, /outbox\."deadAt" IS NULL/);
  assert.match(sql, /"deadAt" = \$5/);
  assert.match(sql, /WHERE "publishedAt" IS NOT NULL/);
  assert.match(dispatcher, /item\.attemptCount >= 12/);
  assert.match(dispatcher, /MAX_ATTEMPTS_REACHED/);
  assert.match(dispatcher, /Math\.min\(50, Math\.floor\(requestedLimit\)\)/);
});
