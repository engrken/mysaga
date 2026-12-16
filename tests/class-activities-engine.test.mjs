import test from "node:test";
import assert from "node:assert/strict";
import {
  questionSchema,
  gradeQuizAnswers,
  lessonPagesSchema,
  sanitizeLessonHtml,
  filterStudentActivityAttachments,
  isAssignmentAcceptingSubmissions
} from "../src/lib/class-activities.ts";
import { validDriveLink } from "../src/lib/drive-link.ts";

test("question bank validates all supported question types", () => {
  assert.equal(questionSchema.safeParse({
    type: "MULTIPLE_CHOICE", prompt: "Select the answer", options: ["A", "B"], answer: 1
  }).success, true);
  assert.equal(questionSchema.safeParse({
    type: "TRUE_FALSE", prompt: "A statement", options: ["True", "False"], answer: 0
  }).success, true);
  assert.equal(questionSchema.safeParse({
    type: "SHORT_ANSWER", prompt: "What is 2 + 2?", options: [], answerText: "4"
  }).success, true);
  assert.equal(questionSchema.safeParse({
    type: "ESSAY", prompt: "Explain the process", options: []
  }).success, true);
});

test("multiple-choice, true/false and short-answer grading returns weighted points", () => {
  const questions = [
    { id: "mc", type: "MULTIPLE_CHOICE", prompt: "MC", options: ["a", "b"], answer: 1, points: 2 },
    { id: "tf", type: "TRUE_FALSE", prompt: "TF", options: ["True", "False"], answer: 0, points: 1 },
    { id: "sa", type: "SHORT_ANSWER", prompt: "SA", options: [], answer: 0, answerText: "Ohm", points: 3 }
  ];
  const grade = gradeQuizAnswers(questions, { mc: 1, tf: 0, sa: " ohm " });
  assert.equal(grade.points, 6);
  assert.equal(grade.manualGradingRequired, false);
  assert.deepEqual(grade.questionResults, { mc: true, tf: true, sa: true });
});

test("essay questions remain pending manual grading", () => {
  const grade = gradeQuizAnswers([
    { id: "essay", type: "ESSAY", prompt: "Explain", options: [], answer: 0, points: 5 }
  ], { essay: "A written response" });
  assert.equal(grade.points, 0);
  assert.equal(grade.manualGradingRequired, true);
  assert.equal(grade.questionResults.essay, null);
});

test("lesson branches and sequential targets must resolve to lesson pages", () => {
  const pages = [
    { id: "intro", title: "Introduction", content: "<p>Start</p>", nextPageId: "review", branches: [] },
    { id: "review", title: "Review", content: "<p>Review</p>", nextPageId: null,
      branches: [{ label: "Continue", targetPageId: "intro" }] }
  ];
  assert.equal(lessonPagesSchema.safeParse(pages).success, true);
  assert.equal(lessonPagesSchema.safeParse([{ ...pages[0], nextPageId: "missing" }]).success, false);
});

test("lesson content strips scripts and unsafe link schemes", () => {
  const safe = sanitizeLessonHtml('<p>Welcome</p><script>alert(1)</script><a href="javascript:alert(1)">bad</a>');
  assert.match(safe, /Welcome/);
  assert.doesNotMatch(safe, /<script|javascript:/i);
});

test("Drive links are restricted to HTTPS Drive and Docs hosts", () => {
  assert.equal(validDriveLink("https://drive.google.com/file/d/abc/view"), true);
  assert.equal(validDriveLink("https://docs.google.com/document/d/abc/edit"), true);
  assert.equal(validDriveLink("http://drive.google.com/file/d/abc"), false);
  assert.equal(validDriveLink("https://evil.example/drive.google.com"), false);
});


test("short-answer grading collapses repeated whitespace before comparison", () => {
  const question = { id: "answer", type: "SHORT_ANSWER", prompt: "Answer", options: [], answer: 0, answerText: "Ohm law", points: 2 };
  const grade = gradeQuizAnswers([question], { answer: "  OHM   LAW  " });
  assert.equal(grade.questionResults.answer, true);
  assert.equal(grade.points, 2);
});

test("Drive share URLs must point to individual files, not folders or My Drive", () => {
  assert.equal(validDriveLink("https://drive.google.com/file/d/abc/view"), true);
  assert.equal(validDriveLink("https://drive.google.com/drive/folders/abc"), false);
  assert.equal(validDriveLink("https://drive.google.com/drive/my-drive"), false);
  assert.equal(validDriveLink("https://drive.google.com.evil.example/file/d/abc"), false);
});


test("scheduled activities stay hidden until their publication time", async () => {
  const { isPublicationDue } = await import("../src/lib/class-activities.ts");
  const now = new Date("2026-11-29T08:00:00.000Z");
  assert.equal(isPublicationDue(null, now), true);
  assert.equal(isPublicationDue(undefined, now), true);
  assert.equal(isPublicationDue("2026-11-29T07:59:59.000Z", now), true);
  assert.equal(isPublicationDue(now, now), true);
  assert.equal(isPublicationDue("2026-11-29T08:00:01.000Z", now), false);
});


test("student class-material attachment links stay hidden until availableAt", () => {
  const attachments = [
    { id: "drive", url: "https://drive.google.com/file/d/FILE_ID/view" },
    { id: "external", url: "https://drive.google.com/drive/folders/FOLDER_ID" },
    { id: "r2", url: "/api/activities/materials/download?attachmentId=R2_ID" }
  ];
  const now = new Date("2026-12-15T08:00:00.000Z");

  assert.deepEqual(
    filterStudentActivityAttachments(attachments, "2026-12-15T08:00:01.000Z", now),
    []
  );
  assert.deepEqual(
    filterStudentActivityAttachments(attachments, "2026-12-15T08:00:00.000Z", now),
    attachments
  );
  assert.deepEqual(filterStudentActivityAttachments(attachments, null, now), attachments);
  assert.deepEqual(filterStudentActivityAttachments(attachments, undefined, now), attachments);
  assert.deepEqual(filterStudentActivityAttachments(attachments, "invalid-date", now), []);
});



test("assignment submissions require an open activity whose publication and opening times have arrived", () => {
  const now = new Date("2026-12-15T08:00:00.000Z");
  const base = { status: "OPEN", publishAt: null, availableAt: null };

  assert.equal(isAssignmentAcceptingSubmissions(base, now), true);
  assert.equal(isAssignmentAcceptingSubmissions({
    ...base, publishAt: "2026-12-15T08:00:00.000Z",
    availableAt: "2026-12-15T08:00:00.000Z"
  }, now), true);
  assert.equal(isAssignmentAcceptingSubmissions({
    ...base, publishAt: "2026-12-15T08:00:01.000Z"
  }, now), false);
  assert.equal(isAssignmentAcceptingSubmissions({
    ...base, availableAt: "2026-12-15T08:00:01.000Z"
  }, now), false);
  assert.equal(isAssignmentAcceptingSubmissions({
    ...base, status: "CLOSED"
  }, now), false);
  assert.equal(isAssignmentAcceptingSubmissions({
    ...base, status: "DRAFT"
  }, now), false);
  assert.equal(isAssignmentAcceptingSubmissions({
    ...base, availableAt: "invalid-date"
  }, now), false);
});
