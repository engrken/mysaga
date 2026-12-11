import assert from "node:assert/strict";
import test from "node:test";
import { academicPeriodPrismaFilter, isSameAcademicPeriod } from "../src/lib/academic-period.ts";

test("matches legacy semester names and dash variants", () => {
  assert.equal(isSameAcademicPeriod({ academicYear: "2026–2027", term: "First Semester" }, "2026-2027", "1st Semester"), true);
});
test("excludes a different semester in the same year", () => {
  assert.equal(isSameAcademicPeriod({ academicYear: "2026-2027", term: "2nd Semester" }, "2026-2027", "1st Semester"), false);
});
test("matches the selected trimester only", () => {
  assert.equal(isSameAcademicPeriod({ academicYear: "2026 - 2027", term: "Third Trimester" }, "2026-2027", "3rd Trimester"), true);
  assert.equal(isSameAcademicPeriod({ academicYear: "2026-2027", term: "2nd Trimester" }, "2026-2027", "3rd Trimester"), false);
});
test("excludes a different academic year", () => {
  assert.equal(isSameAcademicPeriod({ academicYear: "2025-2026", term: "First Semester" }, "2026-2027", "1st Semester"), false);
});

test("Prisma period filter includes legacy academic-year dash variants and ordinal aliases", () => {
  const filter = academicPeriodPrismaFilter("2026-2027", "1st Semester");
  assert.ok(filter.academicYear.in.includes("2026–2027"));
  assert.ok(filter.academicYear.in.includes("2026 - 2027"));
  assert.ok(filter.term.in.includes("First Semester"));
  assert.equal(filter.academicYear.mode, "insensitive");
  assert.equal(filter.term.mode, "insensitive");
});
