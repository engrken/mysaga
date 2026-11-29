import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const workspace = read("../src/components/ClassActivities.tsx");
const portal = read("../src/components/Portal.tsx");
const teacherApi = read("../src/app/api/teacher/activities/route.ts");

test("teacher Activities explains the grade-submission lock and offers a route to Recall grades", () => {
  assert.match(workspace, /const locked = gradeStatus !== "DRAFT"/);
  assert.ok(workspace.includes("`This class's grade record is ${gradeStatusLabel}. SAGA disables Activity creation, editing, publication, and grade changes after grades are submitted or verified, so new assessments cannot alter an official grade record. Open Final grades & submit and choose Recall grades to return this class to Draft. The Add activity button will become available again after the class is back in Draft.`"));
  assert.match(workspace, /Why is Add activity disabled\?/);
  assert.match(workspace, /Recall grades to return this class to Draft/);
  assert.match(workspace, /actionLabel=\{locked && onOpenFinalGrades \? "Open Final grades & submit" : undefined\}/);
  assert.match(portal, /gradeStatus=\{detail\.gradeStatus\}/);
  assert.match(portal, /onOpenFinalGrades=\{\(\) => openClassSection\("final"\)\}/);
});

test("activity search is progressive disclosure and status filters distinguish scheduled from published", () => {
  assert.match(workspace, /activities\.length > 8 && <details/);
  assert.match(workspace, /<summary className="btn btn-sm btn-outline-secondary">Find an activity<\/summary>/);
  assert.match(workspace, /value="SCHEDULED">Scheduled/);
  assert.match(workspace, /value="PUBLISHED">Published/);
  assert.match(workspace, /activityStage\(activity\) === activityStatus/);
});

test("teacher API continues to enforce the class grade-state lock server-side", () => {
  assert.match(teacherApi, /if \(locked\[0\]\.gradeStatus !== "DRAFT"\) return error\("Recall the class record to draft before making this change\.", 409\)/);
});
