import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("student Live Quiz authorization checks enrollment with existence lookups instead of full rosters", () => {
  const routes = [
    "src/app/api/lms/live-quiz/join/route.ts",
    "src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts",
    "src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts",
    "src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts",
    "src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts"
  ];
  for (const file of routes) {
    const route = read(file);
    assert.match(route, /enrollment\.findFirst\(/, file + " must perform an existence lookup.");
    assert.doesNotMatch(route, /enrollment\.findMany\(/,
      file + " must not materialize the full class roster for a boolean authorization check.");
  }
});

test("Live Quiz command endpoints bound JSON request bodies before parsing", () => {
  const join = read("src/app/api/lms/live-quiz/join/route.ts");
  const create = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  const control = read("src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts");
  const answers = read("src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts");
  const outbox = read("src/app/api/lms/live-quiz/operations/outbox/route.ts");
  assert.match(join, /readBoundedLiveQuizJsonBody\(request, 1_024\)/);
  assert.match(create, /readBoundedLiveQuizJsonBody\(request, 4_096\)/);
  assert.match(control, /readBoundedLiveQuizJsonBody\(request, 1_024\)/);
  assert.match(answers, /readBoundedLiveQuizJsonBody\(request, 16_384\)/);
  assert.match(outbox, /readBoundedLiveQuizJsonBody\(request, 4_096\)/);
  for (const route of [join, create, control, answers, outbox]) {
    assert.doesNotMatch(route, /request\.json\(\)|request\.text\(\)/,
      "Every Live Quiz JSON command must enforce its stream byte limit before buffering or parsing.");
  }
});

test("teacher session creation is runtime-gated, teacher-owned, and tenant-scoped", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  assert.ok(route.includes('requireRole("TEACHER")'));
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
  assert.ok(route.includes('requireRole("TEACHER")'));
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
  assert.match(route, /const terminalRecovery = session\.status === "COMPLETED" \|\| session\.status === "CANCELLED"/);
  assert.match(route, /serverReceivedAt\.getTime\(\) >= session\.completedAt\.getTime\(\)/);
  assert.match(route, /const existingForQuestion = await tx\.lmsLiveQuizAnswer\.findUnique/);
  assert.match(route, /return \{\s*receipt: toReceipt\(existingForQuestion, true\)/);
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
  assert.ok(route.includes('requireRole("TEACHER")'));
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /activityEnrollmentIdentity/);
  assert.match(route, /sequence: \{ gt: after \}/);
  assert.match(route, /take: limit/);
  assert.doesNotMatch(route, /questionSnapshot|answerJson|correctOptionIds/);
});

test("live-session creation allows auto-graded objective question types and excludes manual grading", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  assert.match(route, /isLiveQuizSupportedQuestionType\(question\.questionType\)/);
  const contracts = read("src/lib/live-quiz/contracts.ts");
  for (const type of ["SINGLE_CHOICE", "MULTIPLE_CHOICE", "TRUE_FALSE", "FILL_BLANK", "MATCHING", "ORDERING", "IMAGE_CHOICE", "IMAGE_MARKING", "RANGE_SLIDER"]) {
    assert.match(contracts, new RegExp('"' + type + '"'));
  }
  assert.match(route, /Short Answer and Essay remain in the regular LMS Quiz/);
});


test("interactive Live Quiz host and student components remain behind the independent public UI gate", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  const teacher = read("src/components/ClassActivities.tsx");
  const student = read("src/components/lms/LmsStudentActivities.tsx");
  assert.match(ui, /NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED !== "true"/);
  assert.match(ui, /queueLiveQuizAnswer\(pending\)/);
  assert.match(ui, /getPendingLiveQuizAnswers\(sessionId, participantId\)/);
  assert.match(ui, /acknowledgeLiveQuizAnswer\(item\.idempotencyKey\)/);
  assert.match(ui, /eventSequence/);
  assert.match(ui, /SAGA has not confirmed receipt yet/);
  assert.match(ui, /const isCurrentQuestion = currentQuestionId === item\.questionKey/);
  assert.match(ui, /const currentStillQueued = currentQuestionId/);
  assert.match(ui, /currentQuestionId, participantId, syncPending/);
  assert.match(ui, /function LiveQuizStudentPanelEnabled[\s\S]*?SESSION_RESUMED[\s\S]*?questionFromPayload\(payload\.question\) \?\? current\.currentQuestion/);
  assert.match(teacher, /LiveQuizHostLauncher quizId=\{activity\.quiz\.id\}/);
  assert.match(student, /LiveQuizStudentPanel disabled=\{readOnly \|\| busy\}/);
});


test("student replay advances over host-only event rows without exposing their payloads", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts");
  const replayStart = ui.indexOf("const pollEvents = useCallback(async (sessionId: string)");
  const replayEnd = ui.indexOf("const currentQuestionId", replayStart);
  assert.ok(replayStart >= 0 && replayEnd > replayStart);
  const studentReplay = ui.slice(replayStart, replayEnd);
  assert.match(studentReplay, /data\.nextAfterSequence/);
  assert.match(studentReplay, /replayCursorBeforePage/);
  assert.match(studentReplay, /hasMore = data\.hasMore && replayCursor > replayCursorBeforePage/);
  assert.match(route, /events\.flatMap\(event => \{/);
  assert.match(route, /return serialized \? \[serialized\] : \[\]/);
  assert.doesNotMatch(route, /JOIN_CODE_ROTATED: \[/);
});

test("student sees the current question while paused but cannot submit", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.match(ui, /\(session\.status === "IN_PROGRESS" \|\| session\.status === "PAUSED"\) && session\.currentQuestion/);
  assert.match(ui, /const canAnswer = session\?\.status === "IN_PROGRESS"/);
  assert.match(ui, /disabled=\{!canAnswer \|\| disabled\}/);
  assert.match(ui, /session\.status === "PAUSED" \? "Paused"/);
});

test("student heartbeat refreshes tenant-scoped participant presence and logs stale reconnects", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /isLiveQuizRuntimeEnabled\(\)/);
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /lastSeenAt: now/);
  assert.match(route, /PRESENCE_WINDOW_MS = 90_000/);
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
  assert.ok(ui.includes("window.setInterval(sendHeartbeat, 30_000)"));
});


test("host PIN rotation is owner-only, digest-only, rate-limited, and invalidates the former code", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/rotate-pin/route.ts");
  assert.ok(route.includes('requireRole("TEACHER")'));
  assert.match(route, /canTeacherHostLiveQuizSession/);
  assert.match(route, /checkAuthThrottle/);
  assert.match(route, /generateLiveQuizJoinCode/);
  assert.match(route, /digestLiveQuizJoinCode/);
  assert.match(route, /FOR UPDATE/);
  assert.match(route, /joinCodeHash/);
  assert.match(route, /JOIN_CODE_ROTATED/);
  assert.equal(route.includes("console.log"), false);
  assert.equal(route.includes("console.error"), false);
});

test("host recovery is teacher-owned, tenant-scoped, and does not reissue the one-time PIN", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  const getRoute = route.slice(route.indexOf("export async function GET"));
  assert.match(getRoute, /requireRole\("TEACHER"\)/);
  assert.match(getRoute, /schoolId: teacher\.schoolId,[\s\S]*?teacherId: teacher\.id/);
  assert.match(getRoute, /hostTeacherId: teacher\.id/);
  assert.match(getRoute, /status: \{ in: \["WAITING", "IN_PROGRESS", "PAUSED"\] \}/);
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

test("leaderboard paging is restricted to the teacher and keeps student peers anonymous", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts");
  assert.match(route, /requestedOffset/);
  assert.match(route, /const leaderboardOffset = teacher \? parsedOffset : 0/);
  assert.match(route, /skip: leaderboardOffset/);
  assert.match(route, /rank: leaderboardOffset \+ index \+ 1/);
  assert.match(route, /pageOffset: leaderboardOffset/);
  assert.match(route, /hasMore: totalParticipants > leaderboardOffset \+ participants\.length/);
});

test("leaderboard is tenant- and participant-gated, uses game points, and hides peer identities from students", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts");
  assert.ok(route.includes('requireRole("TEACHER")'));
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
  assert.match(ui, /SAGA will mark this connection stale after 90 seconds/);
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


test("Live Quiz event transport uses bounded SSE notifications with durable replay fallback", () => {
  const route = read("src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts");
  const stream = read("src/lib/live-quiz/event-stream.ts");
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.match(route, /request\.headers\.get\("accept"\)\?\.includes\("text\/event-stream"\)/);
  assert.match(route, /request\.headers\.get\("last-event-id"\)/);
  assert.match(route, /export const maxDuration = 30/);
  assert.ok(route.includes("timing: { pollMs: realtime.configured ? 30_000 : 1_500 }"));
  assert.match(stream, /windowMs: 22_000/);
  assert.match(stream, /pollMs: 1_500/);
  assert.match(stream, /id: \$\{snapshot\.eventSequence\}/);
  assert.match(stream, /controller\.close\(\)/);
  assert.match(ui, /new EventSource/);
  assert.match(ui, /source\.onmessage/);
  assert.match(ui, /15_000/);
  assert.equal(ui.split("source?.close()").length - 1, 2, "Both teacher and student event streams must close on unmount.");
});

test("JSON replay polling runs only while SSE is unavailable and stops when the stream reconnects", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.equal((ui.match(/source\.onerror = startFallback/g) ?? []).length, 2);
  assert.equal((ui.match(/source\.onopen = stopFallback/g) ?? []).length, 2);
  assert.equal((ui.match(/fallback = window\.setInterval/g) ?? []).length, 2);
  assert.match(ui, /typeof EventSource === "undefined"/);
  assert.match(ui, /fallback !== null\) window\.clearInterval\(fallback\)/);
});

test("outbox scheduler delegates bearer-secret authorization to the Node server helper", () => {
  const route = read("src/app/api/cron/live-quiz-outbox/route.ts");
  const auth = read("src/lib/live-quiz/outbox-cron-auth.ts");
  const config = read("vercel.json");
  assert.match(route, /isAuthorizedLiveQuizOutboxRequest\(request\)/);
  assert.match(route, /return NextResponse\.json\(\{ error: "Unauthorized\." \}, \{ status: 401/);
  assert.match(route, /export const maxDuration = 10/);
  assert.match(route, /maintainAndDispatchPendingLiveQuizOutbox\(25\)/);
  assert.match(auth, /process\.env\.CRON_SECRET/);
  assert.match(auth, /request\.headers\.get\("authorization"\)/);
  assert.match(auth, /Buffer\.byteLength/);
  assert.match(auth, /timingSafeEqual\(Buffer\.from\(supplied\), Buffer\.from\(expected\)\)/);
  assert.doesNotMatch(route, /NEXT_PUBLIC_/);
  const vercelConfig = JSON.parse(config);
  assert.equal(
    (vercelConfig.crons ?? []).some(item => item.path === "/api/cron/live-quiz-outbox"),
    false,
    "The Live Quiz maintenance endpoint must not be duplicated in legacy cron configuration."
  );
  assert.deepEqual(vercelConfig.schedules?.["live-quiz-outbox-maintenance"], {
    path: "/api/cron/live-quiz-outbox",
    schedule: "*/15 * * * *",
    requestMethod: "GET"
  });
});

test("outbox uses transactional enqueue, bounded retries, dead-letter protection, and published-only retention", () => {
  const outbox = read("src/lib/live-quiz/outbox.ts");
  const sql = read("src/lib/live-quiz/outbox-sql.ts");
  const dispatcher = read("src/lib/live-quiz/outbox-dispatcher.ts");
  assert.match(outbox, /tx: Prisma\.TransactionClient/);
  assert.match(outbox, /isUpstashLiveQuizTransportConfigured\(\)/);
  assert.match(outbox, /tx\.lmsLiveQuizOutbox\.create/);
  assert.match(sql, /FOR UPDATE SKIP LOCKED/);
  assert.match(sql, /outbox\."deadAt" IS NULL/);
  assert.match(sql, /"deadAt" = \$5/);
  assert.match(sql, /WHERE "publishedAt" IS NOT NULL/);
  assert.match(dispatcher, /item\.attemptCount >= 12/);
  assert.match(dispatcher, /MAX_ATTEMPTS_REACHED/);
  assert.match(dispatcher, /Math\.min\(50, Math\.floor\(requestedLimit\)\)/);
});

test("student leaderboard refresh is throttled to a 30-second cadence with event-driven updates", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  assert.ok(ui.includes("sessionIsActive ? window.setInterval(refresh, 30_000) : null"));
  assert.ok(ui.includes("void refreshLeaderboard(session.id)"));
});

test("student leave retries and protects queued answers until server receipt", () => {
  const ui = read("src/components/lms/LiveQuizClient.tsx");
  const leaveStart = ui.indexOf("const leavePanel = async () =>");
  const leaveEnd = ui.indexOf("const question = session?.currentQuestion", leaveStart);
  assert.ok(leaveStart >= 0 && leaveEnd > leaveStart);
  const leaveHandler = ui.slice(leaveStart, leaveEnd);
  assert.match(leaveHandler, /getPendingLiveQuizAnswers\(activeSessionId, activeParticipantId\)/);
  assert.match(leaveHandler, /await syncPending\(activeSessionId, activeParticipantId, session\?\.currentQuestion\?\.id\)/);
  assert.match(leaveHandler, /stillQueued\.length > 0/);
  assert.match(leaveHandler, /activeSessionId && !activeParticipantId/);
  assert.match(leaveHandler, /Rejoin the session before leaving/);
  assert.match(leaveHandler, /Stay in the session and reconnect before leaving/);
  assert.ok(leaveHandler.indexOf("getPendingLiveQuizAnswers") < leaveHandler.indexOf("/leave`"));
});
