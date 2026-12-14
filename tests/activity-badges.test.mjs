import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { countUnreadLessons } from "../src/lib/activity-badges.ts";

const read = relative => readFileSync(new URL("../" + relative, import.meta.url), "utf8");

test("counts accessible lessons that have not been completed", () => {
  const count = countUnreadLessons([
    { isLocked: false, isPreview: false, prerequisiteId: null, progress: [], prerequisite: null },
    { isLocked: false, isPreview: false, prerequisiteId: null, progress: [{ isCompleted: false }], prerequisite: null },
    { isLocked: false, isPreview: false, prerequisiteId: null, progress: [{ isCompleted: true }], prerequisite: null }
  ]);
  assert.equal(count, 2);
});

test("does not count a locked lesson until its prerequisite is complete", () => {
  const lesson = {
    isLocked: true,
    isPreview: false,
    prerequisiteId: "prerequisite",
    progress: [],
    prerequisite: { progress: [{ isCompleted: false }] }
  };
  assert.equal(countUnreadLessons([lesson]), 0);
  assert.equal(countUnreadLessons([{ ...lesson, prerequisite: { progress: [{ isCompleted: true }] } }]), 1);
});

test("counts an explicitly available preview even when the lesson is flagged locked", () => {
  assert.equal(countUnreadLessons([{
    isLocked: true,
    isPreview: true,
    prerequisiteId: null,
    progress: [],
    prerequisite: null
  }]), 1);
});

test("does not count locked lessons without a prerequisite or completed progress", () => {
  assert.equal(countUnreadLessons([{
    isLocked: true,
    isPreview: false,
    prerequisiteId: null,
    progress: [],
    prerequisite: null
  }]), 0);
});

test("badge summary API is authenticated, tenant-scoped, period-filtered, and read-only", () => {
  const route = read("src/app/api/portal/activity-badges/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /schoolId: student\.schoolId/);
  assert.match(route, /teacherId: teacher\.id/);
  assert.match(route, /schoolId: teacher\.schoolId/);
  assert.match(route, /periodFilter\(academicYear, term\)/);
  assert.match(route, /kind: "ASSIGNMENT"/);
  assert.match(route, /status: "OPEN"/);
  assert.match(route, /submissions: \{ none:/);
  assert.match(route, /gradedAt: null/);
  assert.match(route, /status: \{ in: \["OPEN", "CLOSED"\] \}/);
  assert.match(route, /Cache-Control.*private, no-store/);
});
