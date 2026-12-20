import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  authorizeLiveQuizStudentSession,
  canTeacherHostLiveQuizSession
} from "../src/lib/live-quiz/access-control.ts";
import { LIVE_QUIZ_MAX_PARTICIPANTS } from "../src/lib/live-quiz/contracts.ts";

const teacher = { id: "teacher_1", role: "TEACHER", schoolId: "school_a" };
const student = { id: "student_1", role: "STUDENT", schoolId: "school_a" };
const resource = { schoolId: "school_a", hostTeacherId: "teacher_1", subjectSchoolId: "school_a" };
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const read = relative => readFileSync(resolve(root, relative), "utf8");

test("Live Quiz enforces the load-tested 90-student session ceiling", () => {
  assert.equal(LIVE_QUIZ_MAX_PARTICIPANTS, 90);
  const join = read("src/app/api/lms/live-quiz/join/route.ts");
  assert.match(join, /activeParticipantCount >= LIVE_QUIZ_MAX_PARTICIPANTS/);
  assert.match(join, /status: \{ not: "LEFT" \}/);
  assert.match(join, /!terminalRecovery && \(!existing \|\| existing\.status === "LEFT"\)/);
  assert.match(join, /90-student limit/);
});

test("teacher host access requires the matching teacher and tenant", () => {
  assert.equal(canTeacherHostLiveQuizSession(teacher, resource), true);
  assert.equal(canTeacherHostLiveQuizSession(teacher, { ...resource, hostTeacherId: "teacher_2" }), false);
  assert.equal(canTeacherHostLiveQuizSession(teacher, { ...resource, schoolId: "school_b" }), false);
  assert.equal(canTeacherHostLiveQuizSession(teacher, { ...resource, subjectSchoolId: "school_b" }), false);
  assert.equal(canTeacherHostLiveQuizSession({ ...teacher, isDemo: true }, resource), false);
});

test("student access conceals sessions outside the student's school", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_b",
    subjectSchoolId: "school_b",
    enrolled: true,
    participantStatus: "CONNECTED"
  }), { allowed: false, status: 404, reason: "TENANT_MISMATCH" });
});

test("student access rejects inconsistent cross-tenant class relations", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_b",
    enrolled: true,
    participantStatus: "CONNECTED"
  }), { allowed: false, status: 404, reason: "TENANT_MISMATCH" });
});

test("student must have an enrollment matching the resolved class identity", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: false,
    participantStatus: "CONNECTED"
  }), { allowed: false, status: 403, reason: "NOT_ENROLLED" });
});

test("student must join before answer, presence, replay, or leaderboard access", () => {
  for (const participantStatus of [null, "LEFT"]) {
    assert.deepEqual(authorizeLiveQuizStudentSession({
      student,
      sessionSchoolId: "school_a",
      subjectSchoolId: "school_a",
      enrolled: true,
      participantStatus
    }), { allowed: false, status: 403, reason: "NOT_JOINED" });
  }
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: true,
    participantStatus: "CONNECTED"
  }), { allowed: true });
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: true,
    participantStatus: "DISCONNECTED"
  }), { allowed: true });
});

test("join policy allows an enrolled student before a participant row exists", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: true,
    participantAccess: "none"
  }), { allowed: true });
});

test("leave policy permits an existing participant to leave after enrollment is revoked", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: false,
    participantStatus: "LEFT",
    requireEnrollment: false,
    participantAccess: "existing"
  }), { allowed: true });
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: false,
    participantStatus: null,
    requireEnrollment: false,
    participantAccess: "existing"
  }), { allowed: false, status: 403, reason: "NOT_JOINED" });
});

test("terminal recovery permits only the same previously joined participant after leave or enrollment removal", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: false,
    participantStatus: "LEFT",
    requireEnrollment: false,
    participantAccess: "existing"
  }), { allowed: true });
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: false,
    participantStatus: null,
    requireEnrollment: false,
    participantAccess: "existing"
  }), { allowed: false, status: 403, reason: "NOT_JOINED" });
});

test("demo students cannot access session APIs even when tenant and enrollment match", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student: { ...student, isDemo: true },
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: true,
    participantStatus: "CONNECTED"
  }), { allowed: false, status: 423, reason: "DEMO_ACCOUNT" });
});

test("authenticated Live Quiz handlers call the shared teacher and student access policies", () => {
  const create = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  const join = read("src/app/api/lms/live-quiz/join/route.ts");
  const control = read("src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts");
  const answers = read("src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts");
  const events = read("src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts");
  const heartbeat = read("src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts");
  const leaderboard = read("src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts");
  const leave = read("src/app/api/lms/live-quiz/sessions/[sessionId]/leave/route.ts");

  assert.match(create, /requireRole\("TEACHER"\)/);
  assert.match(create, /canTeacherHostLiveQuizSession\(teacher/);
  assert.match(control, /requireRole\("TEACHER"\)/);
  assert.match(control, /canTeacherHostLiveQuizSession\(teacher, session\)/);
  assert.match(events, /canTeacherHostLiveQuizSession\(teacher/);
  assert.match(leaderboard, /canTeacherHostLiveQuizSession\(teacher/);

  for (const route of [join, answers, events, heartbeat, leaderboard, leave]) {
    assert.match(route, /authorizeLiveQuizStudentSession\(/);
  }
  for (const route of [join, answers, events, heartbeat, leaderboard]) {
    assert.match(route, /activityEnrollmentIdentity\(student!?\)/);
  }
  assert.match(join, /participantAccess: terminalRecovery \? "existing" : "none"/);
  assert.match(join, /requireEnrollment: !terminalRecovery/);
  assert.match(join, /const participant = terminalRecovery\s*\?\s*existing/);
  assert.match(join, /const wasDisconnected = !terminalRecovery/);
  assert.match(join, /\["IN_PROGRESS", "PAUSED"\]\.includes\(session\.status\)/);
  assert.match(answers, /participantStatus: participant\.status/);
  assert.match(answers, /const terminalRecovery = session\.status === "COMPLETED" \|\| session\.status === "CANCELLED"/);
  assert.match(answers, /requireEnrollment: !terminalRecovery/);
  assert.match(answers, /participantAccess: terminalRecovery \? "existing" : "active"/);
  assert.match(answers, /if \(terminalRecovery && \([\s\S]*?serverReceivedAt\.getTime\(\) >= session\.completedAt\.getTime\(\)/);
  assert.match(answers, /terminalRecovery \? \{\} : \{ lastSeenAt: serverReceivedAt \}/);
  assert.match(heartbeat, /participantStatus: participant\.status/);
  assert.match(leave, /requireEnrollment: false/);
  assert.match(leave, /participantAccess: "existing"/);
  assert.match(leave, /PRESENCE_WINDOW_MS = 90_000/);
  assert.match(leave, /new Date\(now\.getTime\(\) - PRESENCE_WINDOW_MS\)/);
  assert.doesNotMatch(leave, /45_000/);
});
