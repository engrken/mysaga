import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  activityRubricSchema,
  createActivityRubricEvaluation,
  createDefaultActivityRubric,
  rubricMaximumPoints,
  stableActivityRubricString,
  validateActivityRubric
} from "../src/lib/activity-rubric.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("rubric JSON comparison ignores object key ordering but preserves level and criterion order", () => {
  assert.equal(stableActivityRubricString({ b: 2, a: { d: 4, c: 3 } }),
    stableActivityRubricString({ a: { c: 3, d: 4 }, b: 2 }));
  assert.notEqual(stableActivityRubricString(["first", "second"]),
    stableActivityRubricString(["second", "first"]));
});

test("default assignment rubric is valid, descriptor-complete, and totals its criteria maximums", () => {
  const rubric = createDefaultActivityRubric();
  const result = validateActivityRubric(rubric, true);
  assert.equal(result.valid, true);
  assert.equal(rubric.criteria.length, 3);
  assert.equal(rubric.levels.length, 4);
  assert.equal(rubricMaximumPoints(rubric), 20);
  assert.equal(result.maximumPoints, 20);
});

test("teachers can set their own number of criteria and performance levels within supported limits", () => {
  const rubric = createDefaultActivityRubric();
  const extraLevel = { id: "level-emerging", label: "Emerging" };
  rubric.levels.push(extraLevel);
  for (const criterion of rubric.criteria) {
    const last = criterion.levels.at(-1);
    criterion.levels.push({
      levelId: extraLevel.id,
      points: Math.max(0, last.points - 1),
      descriptor: "Beginning to demonstrate the required evidence."
    });
  }
  rubric.criteria.push({
    id: "criterion-professionalism",
    title: "Professional practice",
    description: "Safety, documentation, and work habits.",
    levels: rubric.levels.map((level, index) => ({
      levelId: level.id,
      points: [7, 6, 5, 4, 3][index],
      descriptor: "Performance descriptor for this level."
    }))
  });
  const result = validateActivityRubric(rubric, true);
  assert.equal(result.valid, true);
  assert.equal(result.maximumPoints, 27);
  assert.equal(rubric.criteria.length, 4);
  assert.equal(rubric.levels.length, 5);
});

test("rubric validation rejects missing level cells, non-descending points, duplicate levels, and blank published descriptors", () => {
  const missingCell = createDefaultActivityRubric();
  missingCell.criteria[0].levels.pop();
  assert.equal(activityRubricSchema.safeParse(missingCell).success, false);

  const increasingPoints = createDefaultActivityRubric();
  increasingPoints.criteria[0].levels[1].points = 12;
  assert.equal(activityRubricSchema.safeParse(increasingPoints).success, false);

  const duplicateLevels = createDefaultActivityRubric();
  duplicateLevels.levels[1].label = duplicateLevels.levels[0].label;
  assert.equal(activityRubricSchema.safeParse(duplicateLevels).success, false);

  const blankDescriptor = createDefaultActivityRubric();
  blankDescriptor.criteria[0].levels[2].descriptor = " ";
  assert.equal(validateActivityRubric(blankDescriptor).valid, true);
  const publishCheck = validateActivityRubric(blankDescriptor, true);
  assert.equal(publishCheck.valid, false);
  if (!publishCheck.valid) assert.match(publishCheck.message, /descriptor/i);
});

test("server-side evaluation calculates the total from selected rubric cells and preserves feedback snapshots", () => {
  const rubric = createDefaultActivityRubric();
  const grade = createActivityRubricEvaluation(rubric, [
    { criterionId: rubric.criteria[0].id, levelId: rubric.levels[1].id, comment: " Clear and accurate. " },
    { criterionId: rubric.criteria[1].id, levelId: rubric.levels[2].id, comment: "Good application." },
    { criterionId: rubric.criteria[2].id, levelId: rubric.levels[3].id, comment: "" }
  ], "  Revise the conclusion.  ", "2026-12-11T10:00:00.000Z");

  assert.equal(grade.totalPoints, 13);
  assert.equal(grade.maximumPoints, 20);
  assert.equal(grade.criteria[0].points, 8);
  assert.equal(grade.criteria[0].levelLabel, "Proficient");
  assert.equal(grade.criteria[0].comment, "Clear and accurate.");
  assert.equal(grade.feedback, "Revise the conclusion.");
  assert.equal(grade.gradedAt, "2026-12-11T10:00:00.000Z");
  assert.deepEqual(grade.rubricSnapshot, rubric);
});

test("server-side evaluation rejects incomplete or duplicate criterion selections", () => {
  const rubric = createDefaultActivityRubric();
  assert.throws(() => createActivityRubricEvaluation(rubric, [], ""), /every rubric criterion/i);
  assert.throws(() => createActivityRubricEvaluation(rubric, [
    { criterionId: rubric.criteria[0].id, levelId: rubric.levels[0].id, comment: "" },
    { criterionId: rubric.criteria[0].id, levelId: rubric.levels[0].id, comment: "" },
    { criterionId: rubric.criteria[2].id, levelId: rubric.levels[1].id, comment: "" }
  ], ""), /every rubric criterion/i);
  assert.throws(() => createActivityRubricEvaluation(rubric, rubric.criteria.map(criterion => ({
    criterionId: criterion.id, levelId: "missing-level", comment: ""
  })), ""), /no longer available/i);
});

test("rubric setup, teacher scoring, student release, gradebook sync, and the migration are connected", () => {
  const editor = read("../src/components/lms/ActivityStudioWorkspace.tsx");
  const teacherUi = read("../src/components/ClassActivities.tsx");
  const teacherApi = read("../src/app/api/teacher/activities/route.ts");
  const studentApi = read("../src/app/api/student/activities/route.ts");
  const schema = read("../prisma/schema.prisma");
  const migration = read("../prisma/migrations/20261211190000_class_activity_rubrics/migration.sql");

  assert.ok(editor.includes("<RubricBuilder"));
  assert.ok(editor.includes('value={draft.gradingMode}'));
  assert.ok(editor.includes("validateActivityRubric(draft.rubric, publish)"));
  assert.ok(editor.includes("draft.rubricLocked"));
  assert.ok(teacherUi.includes('action: "grade-rubric"'));
  assert.ok(teacherUi.includes('action: "offline-grade-rubric"'));
  assert.ok(teacherUi.includes("<RubricReadOnly"));
  assert.ok(teacherApi.includes('action: z.literal("grade-rubric")'));
  assert.ok(teacherApi.includes("createActivityRubricEvaluation"));
  assert.ok(teacherApi.includes("tx.score.upsert"));
  assert.ok(teacherApi.includes("activity.gradingMode === \"RUBRIC\""));
  assert.ok(studentApi.includes("rubricEvaluations"));
  assert.ok(studentApi.includes("rubricEvaluation: release && submission.gradedAt"));
  assert.ok(schema.includes('gradingMode    String              @default("POINTS")'));
  assert.ok(schema.includes("rubricLockedAt DateTime?"));
  assert.ok(schema.includes("model ActivityRubricEvaluation"));
  assert.ok(migration.includes('"rubricLockedAt" TIMESTAMP(3)'));
  assert.ok(migration.includes('ADD COLUMN "rubric" JSONB'));
  assert.ok(migration.includes('CREATE TABLE "ActivityRubricEvaluation"'));
});

test("My classes dropdown hover target touches its parent at desktop and mobile breakpoints", () => {
  const css = read("../src/app/globals.css");
  assert.ok(css.includes(".portal-nav-class-menu .portal-top-class-list{display:none;position:absolute;top:100%;"));
  assert.ok(css.includes(".portal-nav-class-menu .portal-top-class-list{top:100%;"));
  assert.doesNotMatch(css, /portal-nav-class-menu \.portal-top-class-list\{[^}]*top:calc\(100%\s*\+\s*(?:6|8)px\)/);
});
