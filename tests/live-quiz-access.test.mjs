import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  authorizeLiveQuizStudentSession,
  canTeacherHostLiveQuizSession,
  isLiveQuizPilotTeacherAllowed
} from "../src/lib/live-quiz/access-control.ts";

const teacher = { id: "teacher_1", role: "TEACHER", schoolId: "school_a" };
const student = { id: "student_1", role: "STUDENT", schoolId: "school_a" };
const resource = { schoolId: "school_a", hostTeacherId: "teacher_1", subjectSchoolId: "school_a" };
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const read = relative => readFileSync(resolve(root, relative), "utf8");

test("teacher host access requires the matching teacher and tenant", () => {
  assert.equal(canTeacherHostLiveQuizSession(teacher, resource), true);
  assert.equal(canTeacherHostLiveQuizSession(teacher, { ...resource, hostTeacherId: "teacher_2" }), false);
  assert.equal(canTeacherHostLiveQuizSession(teacher, { ...resource, schoolId: "school_b" }), false);
  assert.equal(canTeacherHostLiveQuizSession(teacher, { ...resource, subjectSchoolId: "school_b" }), false);
  assert.equal(canTeacherHostLiveQuizSession({ ...teacher, isDemo: true }, resource), false);
});

test("pilot teacher allowlist is explicit and fail-closed", () => {
  assert.equal(isLiveQuizPilotTeacherAllowed("teacher_1", "teacher_1, teacher_2"), true);
  assert.equal(isLiveQuizPilotTeacherAllowed("teacher_2", "teacher_1, teacher_2"), true);
  assert.equal(isLiveQuizPilotTeacherAllowed("teacher_3", "teacher_1, teacher_2"), false);
  assert.equal(isLiveQuizPilotTeacherAllowed("teacher_1", ""), false);
  assert.equal(isLiveQuizPilotTeacherAllowed("", "teacher_1"), false);
});

test("student policy fails closed when the owning teacher is not in the pilot", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: true,
    pilotTeacherAllowed: false,
    participantStatus: "CONNECTED"
  }), { allowed: false, status: 404, reason: "PILOT_NOT_ENABLED" });
});

test("student access conceals sessions outside the student's school", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_b",
    subjectSchoolId: "school_b",
    enrolled: true,
    pilotTeacherAllowed: true,
    participantStatus: "CONNECTED"
  }), { allowed: false, status: 404, reason: "TENANT_MISMATCH" });
});

test("student access rejects inconsistent cross-tenant class relations", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_b",
    enrolled: true,
    pilotTeacherAllowed: true,
    participantStatus: "CONNECTED"
  }), { allowed: false, status: 404, reason: "TENANT_MISMATCH" });
});

test("student must have an enrollment matching the resolved class identity", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: false,
    pilotTeacherAllowed: true,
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
    pilotTeacherAllowed: true,
      participantStatus
    }), { allowed: false, status: 403, reason: "NOT_JOINED" });
  }
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: true,
    pilotTeacherAllowed: true,
    participantStatus: "CONNECTED"
  }), { allowed: true });
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: true,
    pilotTeacherAllowed: true,
    participantStatus: "DISCONNECTED"
  }), { allowed: true });
});

test("join policy allows an enrolled student before a participant row exists", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: true,
    pilotTeacherAllowed: true,
    participantAccess: "none"
  }), { allowed: true });
});

test("leave policy permits an existing participant to leave after enrollment is revoked", () => {
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: false,
    pilotTeacherAllowed: true,
    participantStatus: "LEFT",
    requireEnrollment: false,
    participantAccess: "existing"
  }), { allowed: true });
  assert.deepEqual(authorizeLiveQuizStudentSession({
    student,
    sessionSchoolId: "school_a",
    subjectSchoolId: "school_a",
    enrolled: false,
    pilotTeacherAllowed: true,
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
    pilotTeacherAllowed: true,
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
  assert.match(create, /isLiveQuizPilotTeacherAllowed\(teacher\.id\)/);
  assert.match(control, /requireRole\("TEACHER"\)/);
  assert.match(control, /canTeacherHostLiveQuizSession\(teacher, session\)/);
  assert.match(control, /isLiveQuizPilotTeacherAllowed\(teacher\.id\)/);
  assert.match(events, /canTeacherHostLiveQuizSession\(teacher/);
  assert.match(leaderboard, /canTeacherHostLiveQuizSession\(teacher/);

  for (const route of [join, answers, events, heartbeat, leaderboard, leave]) {
    assert.match(route, /authorizeLiveQuizStudentSession\(/);
  }
  for (const route of [join, answers, events, heartbeat, leaderboard]) {
    assert.match(route, /activityEnrollmentIdentity\(student!?\)/);
  }
  assert.match(join, /participantAccess: "none"/);
  assert.match(answers, /participantStatus: participant\.status/);
  assert.match(heartbeat, /participantStatus: participant\.status/);
  assert.match(leave, /requireEnrollment: false/);
  assert.match(leave, /participantAccess: "existing"/);
});
