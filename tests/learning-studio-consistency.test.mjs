import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

const activityListItem = read("../src/components/lms/ActivityListItem.tsx");
const workspace = read("../src/components/ClassActivities.tsx");
const quiz = read("../src/components/lms/QuizBuilderWorkspace.tsx");
const assignment = read("../src/components/lms/AssignmentEditorWorkspace.tsx");
const resource = read("../src/components/lms/ResourceEditorWorkspace.tsx");
const legacyBuilder = read("../src/components/lms/LegacyActivityEditorWorkspace.tsx");
const css = read("../src/components/lms/lms-workspace.module.css");
const teacherApi = read("../src/app/api/teacher/activities/route.ts");
const modal = read("../src/components/lms/AddActivityModal.tsx");

test("all legacy learning cards render the same four actions in the requested order", () => {
  const labels = ["Preview", "Edit draft", "Publish activity", "Remove"];
  let previous = -1;
  for (const label of labels) {
    const next = activityListItem.indexOf(`>{label}</button>`);
    assert.ok(next > previous, `${label} should appear after the preceding action`);
    previous = next;
  }
  assert.match(workspace, /visibleActivities\.map\(activity => <ActivityListItem/);
  assert.match(activityListItem, /canEdit/);
  assert.match(activityListItem, /canPublish/);
  assert.match(activityListItem, /canRemove/);
  assert.match(activityListItem, /previewOpen/);
});

test("Quiz Studio title is editable, validated, and passed to persistence", () => {
  assert.match(quiz, /aria-label="Quiz title"/);
  assert.match(quiz, /value=\{quizTitle\}/);
  assert.match(quiz, /onTitleChange\?\.\(event\.target\.value\)/);
  assert.match(quiz, /Enter a quiz title before saving/);
  assert.match(quiz, /onSave: \(input: \{ title: string;/);
  assert.match(quiz, /onSave\(\{ title: quizTitle\.trim\(\), questions, settings, publish \}\)/);
  assert.match(workspace, /onTitleChange=\{value => setDraft/);
  assert.match(workspace, /onSave=\{async \(\{ title, questions, settings, publish \}\)/);
});

test("Assignment and Resource use dedicated full-screen Studio builders", () => {
  assert.match(modal, /kind: "ASSIGNMENT", title: "Assignment"/);
  assert.match(modal, /kind: "RESOURCE", title: "Resource"/);
  assert.match(assignment, /LegacyActivityEditorWorkspace kind="ASSIGNMENT"/);
  assert.match(resource, /LegacyActivityEditorWorkspace kind="RESOURCE"/);
  assert.match(legacyBuilder, /styles\.studioFullscreen/);
  assert.match(legacyBuilder, /CREATE \$\{label\}/);
  assert.match(legacyBuilder, /aria-label=\{resource \? "Resource title" : "Assignment title"\}/);
  assert.match(legacyBuilder, /Close editor/);
  assert.match(legacyBuilder, /Preview student view/);
  assert.match(legacyBuilder, /Save draft/);
  assert.match(legacyBuilder, /Publish assignment/);
  assert.match(workspace, /AssignmentEditorWorkspace/);
  assert.match(workspace, /ResourceEditorWorkspace/);
  assert.match(workspace, /\(\(draft\.kind === "ASSIGNMENT" \|\| draft\.kind === "RESOURCE"\) && legacyStudioOpen\)/);
  assert.match(workspace, /function publishLegacyDraft\(\)/);
});

test("Studio canvas reserves clear space above the site footer", () => {
  assert.match(css, /\.studioFullscreen\s*\{[^}]*padding-bottom:\s*6rem/s);
  assert.match(css, /\.workspace\.studioFullscreen :global\(\.lms-studio-shell\)\s*\{[^}]*min-height:\s*calc\(100vh - 140px\)/s);
  assert.match(css, /\.workspace\.studioFullscreen :global\(\.lms-studio-shell\)\s*\{[^}]*padding-bottom:\s*6rem/s);
  assert.match(css, /\.lms-quiz-title-input/);
});

test("legacy Remove endpoint only deletes unpublished drafts without student work", () => {
  assert.match(teacherApi, /action: z\.literal\("remove"\)/);
  assert.match(teacherApi, /if \(activity\.status !== "DRAFT"\)/);
  assert.match(teacherApi, /activitySubmission\.count\(\{ where: \{ activityId: activity\.id \} \}\)/);
  assert.match(teacherApi, /quizAttempt\.count\(\{ where: \{ activityId: activity\.id \} \}\)/);
  assert.match(teacherApi, /tx\.classActivity\.delete\(\{ where: \{ id: activity\.id \} \}\)/);
});
