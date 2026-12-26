import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const classes = read("src/app/api/student/classes/route.ts");
const grades = read("src/app/api/student/grades/route.ts");
const announcements = read("src/app/api/student/announcements/route.ts");
const announcementRead = read("src/app/api/student/announcements/[announcementId]/read/route.ts");
const lessonProgress = read("src/app/api/lms/lessons/[id]/progress/route.ts");
const lmsActivities = read("src/app/api/student/lms/activities/route.ts");

test("student class listing and join preflight/enrollment use verified school-principal transactions", () => {
  assert.doesNotMatch(classes, /\bprisma\./);
  const getStart = classes.indexOf("export async function GET");
  const postStart = classes.indexOf("export async function POST");
  const get = classes.slice(getStart, postStart);
  const post = classes.slice(postStart);
  assert.ok(get.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(post.includes("tx.subject.findFirst"));
  assert.ok(post.includes("tx.user.findFirst"));
  assert.ok(post.includes("enrollVerifiedStudentInTransaction"));
  assert.ok(post.indexOf("enrollVerifiedStudentInTransaction") < post.indexOf("syncGoogleChatEnrollment"));
});

test("student grades and announcements use school-principal transactions", () => {
  assert.doesNotMatch(grades, /\bprisma\./);
  assert.doesNotMatch(announcements, /\bprisma\./);
  assert.ok(grades.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(grades.includes("tx.enrollment.findMany"));
  assert.ok(announcements.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(announcements.includes("tx.announcement.findMany"));
});

test("announcement read receipt validates membership and writes through one transaction", () => {
  assert.doesNotMatch(announcementRead, /\bprisma\./);
  assert.ok(announcementRead.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(announcementRead.indexOf("tx.announcement.findFirst") < announcementRead.indexOf("tx.announcementRead.upsert"));
});

test("lesson progress validates, serializes and upserts progress in one principal transaction", () => {
  assert.doesNotMatch(lessonProgress, /\bprisma\./);
  assert.ok(lessonProgress.includes("withSchoolPrincipalContextTransaction"));
  const lock = lessonProgress.indexOf("FOR UPDATE");
  const prerequisite = lessonProgress.indexOf("tx.lmsLessonProgress.findUnique", lock);
  const upsert = lessonProgress.indexOf("tx.lmsLessonProgress.upsert", prerequisite);
  assert.ok(lock >= 0 && prerequisite > lock && upsert > prerequisite);
});

test("student LMS activity enrollment, module, submission and quiz reads use the principal transaction", () => {
  assert.doesNotMatch(lmsActivities, /\bprisma\./);
  assert.ok(lmsActivities.includes("withSchoolPrincipalContextTransaction"));
  for (const call of ["tx.enrollment.findMany", "tx.lmsModule.findMany", "tx.activitySubmission.findMany", "tx.quizAttempt.findMany"]) {
    assert.ok(lmsActivities.includes(call), call + " must use the transaction client");
  }
});
