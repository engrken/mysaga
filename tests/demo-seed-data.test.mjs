import test from "node:test";
import assert from "node:assert/strict";
import { createDemoData, isValidDemoSeed, DEMO_GRADE_TREE } from "../src/lib/demo-simulator.ts";

test("DEMO seed contains only synthetic identities and class records", () => {
  const data = createDemoData();
  assert.equal(isValidDemoSeed(data), true);
  assert.equal(data.students.length, 6);
  assert.equal(data.classes.length, 2);
  assert.ok(data.students.every(person => person.email.endsWith("@example.test")));
  assert.ok(data.students.every(person => person.id.startsWith("demo-stu-")));
  assert.ok(data.classes.every(course => course.id.startsWith("demo-")));
});

test("DEMO category tree follows immediate-parent grade allocation", () => {
  const roots = DEMO_GRADE_TREE.filter(item => item.parentId === null);
  assert.deepEqual(roots.map(item => item.weight), [60, 40]);
  assert.equal(DEMO_GRADE_TREE.filter(item => item.parentId === "lecture").reduce((sum, item) => sum + item.weight, 0), 100);
  assert.equal(DEMO_GRADE_TREE.filter(item => item.parentId === "major-exams").reduce((sum, item) => sum + item.weight, 0), 50);
  assert.equal(DEMO_GRADE_TREE.filter(item => item.parentId === "laboratory").reduce((sum, item) => sum + item.weight, 0), 100);
});

test("linked assessment references resolve to seeded LMS learning items", () => {
  const data = createDemoData();
  for (const item of data.assessments.filter(record => record.linkedLearningItemId)) {
    assert.ok(data.learningItems.some(learning => learning.id === item.linkedLearningItemId));
  }
});
