import { attendanceDays, consecutiveLateAbsences } from "./attendance";

export type GradeCategoryInput = { name: string; weight: number; conversionBase: number };

export const CLASS_REMARK_OPTIONS = [
  { label: "PASSED", value: "PASSED" },
  { label: "FAILED", value: "FAILED" },
  { label: "INC", value: "INC" },
  { label: "NP", value: "NP" },
  { label: "DROPPED", value: "DROPPED" }
] as const;

export type ClassRemark = typeof CLASS_REMARK_OPTIONS[number]["value"];
const CLASS_REMARK_CODES: ReadonlySet<string> = new Set(CLASS_REMARK_OPTIONS.map(option => option.value));

/** Normalize legacy class-remark labels and abbreviations to one stored code. */
export function normalizeRemark(remark: string | null | undefined): string {
  const value = String(remark ?? "").trim().toUpperCase();
  if (value === "INCOMPLETE") return "INC";
  if (/^NO\s+(?:(?:EXAM(?:INATION)?|EXAMINATION)\s+)?PERMIT(?:\s*\(NP\))?$/.test(value)) return "NP";
  if (value === "DRP" || value === "DROP") return "DROPPED";
  if (value === "PASS") return "PASSED";
  if (value === "FAIL" || value === "NOT PASSED") return "FAILED";
  return value;
}

/** Return the compact status representation used in exported grade sheets. */
export function gradeRemarkExportCode(remark: string | null | undefined): string {
  const value = normalizeRemark(remark);
  if (value === "DROPPED") return "DRP";
  if (value === "FAILED") return "FAIL";
  return value;
}

export function isClassRemark(remark: string | null | undefined): boolean {
  return CLASS_REMARK_CODES.has(normalizeRemark(remark));
}

/** True only for the canonical dropped status; other special remarks retain their numeric grade. */
export function isDroppedRemark(remark: string | null | undefined): boolean {
  return normalizeRemark(remark) === "DROPPED";
}

/** Category weights below the course roots are percentage points within the
 * root group. Grandchildren divide their direct parent's allocation. */
export type GradeAllocationCategory = { id: string; parentId?: string | null; weight: number };

export function expectedChildAllocation(parentId: string | null, categories: GradeAllocationCategory[]) {
  if (!parentId) return 100;
  const parent = categories.find(category => category.id === parentId);
  return parent?.parentId ? parent.weight : 100;
}

export function remainingChildAllocation(parentId: string | null, categories: GradeAllocationCategory[], exceptId?: string) {
  const expected = expectedChildAllocation(parentId, categories);
  const used = categories.filter(category => (category.parentId ?? null) === parentId && category.id !== exceptId)
    .reduce((sum, category) => sum + category.weight, 0);
  return Math.max(0, expected - used);
}

export function firstOverallocatedCategoryGroup(categories: GradeAllocationCategory[]) {
  for (const parentId of new Set(categories.map(category => category.parentId ?? null))) {
    const allocated = categories.filter(category => (category.parentId ?? null) === parentId)
      .reduce((sum, category) => sum + category.weight, 0);
    const expected = expectedChildAllocation(parentId, categories);
    if (allocated > expected + 0.01) return { parentId, allocated, expected };
  }
  return null;
}

export const SAMPLE_CATEGORIES: GradeCategoryInput[] = [
  { name: "Design", weight: 20, conversionBase: 50 },
  { name: "Program Flow", weight: 30, conversionBase: 50 },
  { name: "Prototype", weight: 25, conversionBase: 50 },
  { name: "Activities", weight: 15, conversionBase: 50 },
  { name: "Attendance, Recitation & Participation", weight: 10, conversionBase: 50 }
];

/** First-level children share 100% of their root component. Deeper children
 * split the parent allocation using percentage points on that same scale. */
export const LECTURE_LAB_GRADING_TEMPLATE = [
  { key: "lecture", parentKey: null, name: "Lecture", weight: 60 },
  { key: "major-examinations", parentKey: "lecture", name: "Major Examinations", weight: 50 },
  { key: "prelim", parentKey: "major-examinations", name: "Prelim", weight: 10 },
  { key: "midterm", parentKey: "major-examinations", name: "Midterm", weight: 15 },
  { key: "finals", parentKey: "major-examinations", name: "Finals", weight: 25 },
  { key: "self-evaluation", parentKey: "lecture", name: "Self-Evaluation Exercises", weight: 25 },
  { key: "quizzes-assignments", parentKey: "lecture", name: "Quizzes/Assignments", weight: 15 },
  { key: "attendance-participation", parentKey: "lecture", name: "Attendance/Class Participation", weight: 10 },
  { key: "laboratory", parentKey: null, name: "Laboratory", weight: 40 },
  { key: "laboratory-exam", parentKey: "laboratory", name: "Laboratory Exam (Written/Practical)", weight: 50 },
  { key: "laboratory-exercise", parentKey: "laboratory", name: "Laboratory Exercise", weight: 50 }
] as const;

/** Lecture-only classes use the same internal allocation, with Lecture at 100%. */
export const LECTURE_ONLY_GRADING_TEMPLATE = LECTURE_LAB_GRADING_TEMPLATE
  .filter(category => category.key !== "laboratory" && category.parentKey !== "laboratory")
  .map(category => category.key === "lecture" ? { ...category, weight: 100 } : category);

/** Laboratory-only classes use Laboratory as the 100% course component. */
export const LABORATORY_ONLY_GRADING_TEMPLATE = LECTURE_LAB_GRADING_TEMPLATE
  .filter(category => category.key === "laboratory" || category.parentKey === "laboratory")
  .map(category => category.key === "laboratory" ? { ...category, weight: 100 } : category);

export const SAMPLE_GRADE_BANDS = [
  { minPercent: 98, finalGrade: "1.00", remarks: "Passed" }, { minPercent: 95, finalGrade: "1.25", remarks: "Passed" },
  { minPercent: 92, finalGrade: "1.50", remarks: "Passed" }, { minPercent: 89, finalGrade: "1.75", remarks: "Passed" },
  { minPercent: 86, finalGrade: "2.00", remarks: "Passed" }, { minPercent: 83, finalGrade: "2.25", remarks: "Passed" },
  { minPercent: 80, finalGrade: "2.50", remarks: "Passed" }, { minPercent: 77, finalGrade: "2.75", remarks: "Passed" },
  { minPercent: 75, finalGrade: "3.00", remarks: "Passed" }, { minPercent: 0, finalGrade: "5.00", remarks: "Failed" }
];

export type GradeCalculationCategory = {
  id: string;
  name?: string;
  parentId?: string | null;
  weight: number;
  conversionBase?: number;
  assessments: Array<{
    title?: string;
    dueDate?: Date | string | null;
    maxScore: number;
    weight?: number | null;
    scores: Array<{ points: number | null; remark?: string | null }>;
  }>;
};

export type GradeContribution = {
  categoryId: string;
  percent: number | null;
  courseWeight: number;
  earnedCourse: number | null;
  withinRootWeight: number;
  earnedWithinRoot: number | null;
  recordedItems: number;
  pendingItems: number;
  excusedItems: number;
};

/** Convert a raw item percentage using the school's grading base. */
export function convertRawPercent(rawPercent: number, conversionBase = 50) {
  const base = Math.min(100, Math.max(1, conversionBase));
  return Math.round((rawPercent * base / 100 + (100 - base)) * 100) / 100;
}

const roundPercent = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const RECORDED_SCORE_REMARKS = new Set(["PRESENT", "LATE", "ABSENT", "DID_NOT_SUBMIT"]);
const scoreRemark = (assessment: GradeCalculationCategory["assessments"][number]) =>
  String(assessment.scores[0]?.remark ?? "").trim().toLocaleUpperCase();
const isExcused = (assessment: GradeCalculationCategory["assessments"][number]) =>
  scoreRemark(assessment) === "EXCUSED";
const isRecorded = (assessment: GradeCalculationCategory["assessments"][number]) => {
  const score = assessment.scores[0];
  if (!score || isExcused(assessment)) return false;
  return (score.points != null && Number.isFinite(score.points)) ||
    RECORDED_SCORE_REMARKS.has(scoreRemark(assessment));
};

const isAttendanceItem = (title?: string) => !!title && title.toLocaleLowerCase().startsWith("attendance ·");

/**
 * A blank score is pending (not a zero). ABSENT/DID_NOT_SUBMIT are recorded
 * zeros, while EXCUSED is omitted from the denominator. Category percentages
 * are based on recorded assessments until the class record is complete.
 *
 * Attendance must use an actual present/absent ratio, not the academic
 * grade-transmutation base used for quizzes and examinations.
 */
type GradeAssessment = GradeCalculationCategory["assessments"][number];

function convertedLateAssessments(assessments: GradeAssessment[]) {
  const items = assessments.map((assessment, index) => ({ ...assessment, id: String(index) }));
  const converted = consecutiveLateAbsences(attendanceDays(items), id => scoreRemark(assessments[Number(id)]));
  return new Set([...converted].map(id => assessments[Number(id)]));
}

export function calculateCategoryPercent(
  category: Pick<GradeCalculationCategory, "conversionBase" | "assessments">,
  converted = convertedLateAssessments(category.assessments)
) {
  const active = category.assessments.filter(assessment =>
    !isExcused(assessment) && isRecorded(assessment)
  );
  if (!active.length) return null;
  const isAttendance = category.assessments.length > 0 && category.assessments.every(item => isAttendanceItem(item.title));
  const base = isAttendance ? 100 : category.conversionBase ?? 50;
  const transmute = (rawPercent: number) => convertRawPercent(rawPercent, base);
  const rawPoints = (assessment: GradeCalculationCategory["assessments"][number]) => {
    const score = assessment.scores[0];
    const remark = scoreRemark(assessment);
    if (remark === "LATE" && isAttendanceItem(assessment.title)) return converted.has(assessment) ? 0 : assessment.maxScore;
    return remark === "PRESENT" ? assessment.maxScore :
      remark === "ABSENT" || remark === "DID_NOT_SUBMIT" ? 0 : score?.points ?? 0;
  };
  if (category.assessments.some(assessment => assessment.weight !== null && assessment.weight !== undefined)) {
    const totalWeight = active.reduce((sum, assessment) => sum + (assessment.weight ?? 0), 0);
    if (!totalWeight) return null;
    const weighted = active.reduce((sum, assessment) => (
      sum + transmute(rawPoints(assessment) / assessment.maxScore * 100) * (assessment.weight ?? 0)
    ), 0);
    return roundPercent(weighted / totalWeight);
  }
  const possible = active.reduce((sum, assessment) => sum + assessment.maxScore, 0);
  const earned = active.reduce((sum, assessment) => sum + rawPoints(assessment), 0);
  return possible ? roundPercent(transmute(earned / possible * 100)) : null;
}

/**
 * The existing SAGA hierarchy uses percentage points on the root group's
 * 100-point scale: e.g. a 25% Lecture subcategory within Lecture 60% has
 * a maximum 15 percentage-point course contribution.
 *
 * Contributions and the course total both use 2-decimal rounding, so the
 * displayed category contributions always add up to the displayed total.
 */
export function calculateGradeBreakdown(categories: GradeCalculationCategory[]) {
  const byId = new Map(categories.map(category => [category.id, category]));
  const withChildren = new Set(categories.filter(category => category.parentId).map(category => category.parentId));
  const items: GradeContribution[] = [];
  const converted = convertedLateAssessments(categories.flatMap(category => category.assessments));
  for (const category of categories) {
    if (withChildren.has(category.id)) continue;
    let root = category;
    const visited = new Set([category.id]);
    let valid = true;
    while (root.parentId) {
      if (visited.has(root.parentId) || !byId.has(root.parentId)) { valid = false; break; }
      visited.add(root.parentId);
      root = byId.get(root.parentId)!;
    }
    if (!valid) continue;
    const courseWeight = category.id === root.id ? root.weight : root.weight * category.weight / 100;
    const withinRootWeight = category.id === root.id ? root.weight : category.weight;
    const inheritedBase = category.parentId ? byId.get(category.parentId)?.conversionBase : category.conversionBase;
    const percent = calculateCategoryPercent({ conversionBase: inheritedBase ?? 50, assessments: category.assessments }, converted);
    items.push({
      categoryId: category.id,
      percent,
      courseWeight: roundPercent(courseWeight),
      earnedCourse: percent === null ? null : roundPercent(percent * courseWeight / 100),
      withinRootWeight: roundPercent(withinRootWeight),
      earnedWithinRoot: percent === null ? null : roundPercent(percent * withinRootWeight / 100),
      recordedItems: category.assessments.filter(isRecorded).length,
      pendingItems: category.assessments.filter(assessment => !isExcused(assessment) && !isRecorded(assessment)).length,
      excusedItems: category.assessments.filter(assessment => isExcused(assessment)).length
    });
  }
  const recorded = items.filter(item => item.earnedCourse !== null);
  const domains = categories.filter(category => !category.parentId).map(root => {
    const descendants = new Set([root.id]);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const category of categories) {
        if (category.parentId && descendants.has(category.parentId) && !descendants.has(category.id)) {
          descendants.add(category.id);
          expanded = true;
        }
      }
    }
    const contributions = items.filter(item => descendants.has(item.categoryId) && item.earnedCourse !== null);
    const rawEquivalentPercent = contributions.length
      ? roundPercent(contributions.reduce((sum, item) =>
          sum + (item.categoryId === root.id ? (item.percent ?? 0) : (item.earnedWithinRoot ?? 0)), 0))
      : null;
    const parentWeightedScore = contributions.length
      ? roundPercent(contributions.reduce((sum, item) => sum + (item.earnedCourse ?? 0), 0))
      : null;
    return {
      categoryId: root.id,
      courseWeight: roundPercent(root.weight),
      rawEquivalentPercent,
      parentWeightedScore,
      recordedItems: contributions.reduce((sum, item) => sum + item.recordedItems, 0),
      pendingItems: items.filter(item => descendants.has(item.categoryId)).reduce((sum, item) => sum + item.pendingItems, 0)
    };
  });
  return {
    items,
    domains,
    totalPercent: recorded.length ? roundPercent(recorded.reduce((total, item) => total + (item.earnedCourse ?? 0), 0)) : null
  };
}

export function calculateFinal(categories: GradeCalculationCategory[]) {
  return calculateGradeBreakdown(categories).totalPercent;
}

export type GradeSheetComponentInput = { name: string; percentage: number };

/**
 * Calculate the same read-only component EQ/share pair used by the teacher's
 * Final Grades sheet. Root components show their course-weighted domain share;
 * nested components show their raw EQ multiplied by the configured component
 * percentage. Component display weights never alter the final course grade.
 */
export function calculateGradeComponentSummary(
  categories: GradeCalculationCategory[],
  component: GradeSheetComponentInput,
  breakdown = calculateGradeBreakdown(categories)
) {
  const byId = new Map(categories.map(category => [category.id, category]));
  const pathFor = (category: GradeCalculationCategory) => {
    const names = [category.name ?? ""];
    const visited = new Set([category.id]);
    let parent = category.parentId ? byId.get(category.parentId) : undefined;
    while (parent && !visited.has(parent.id)) {
      names.unshift(parent.name ?? "");
      visited.add(parent.id);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    return names.join(" / ");
  };
  const target = categories.find(category =>
    pathFor(category).trim().toLocaleLowerCase() === component.name.trim().toLocaleLowerCase()
  );
  if (!target) return { rawEquivalentPercent: null, parentWeightedScore: null };
  if (!target.parentId) {
    const domain = breakdown.domains.find(item => item.categoryId === target.id);
    return {
      rawEquivalentPercent: domain?.rawEquivalentPercent ?? null,
      parentWeightedScore: domain?.parentWeightedScore ?? null
    };
  }

  const descendants = new Set([target.id]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const category of categories) {
      if (category.parentId && descendants.has(category.parentId) && !descendants.has(category.id)) {
        descendants.add(category.id);
        expanded = true;
      }
    }
  }
  const leaves = categories.filter(category =>
    descendants.has(category.id) && !categories.some(child => child.parentId === category.id)
  );
  const targetIsAttendance = (target.name ?? "").toLocaleLowerCase().includes("attendance");
  const assessments = leaves.flatMap(category => category.assessments);
  let rawEquivalentPercent: number | null = null;

  if (targetIsAttendance) {
    const sessions = assessments.filter(item => item.title?.toLocaleLowerCase().startsWith("attendance ·"));
    rawEquivalentPercent = sessions.length
      ? calculateCategoryPercent({ conversionBase: 100, assessments: sessions })
      : null;
  } else {
    let weighted = 0;
    let totalWeight = 0;
    let root = target;
    const visited = new Set([target.id]);
    while (root.parentId && !visited.has(root.parentId)) {
      visited.add(root.parentId);
      const parent = byId.get(root.parentId);
      if (!parent) break;
      root = parent;
    }
    for (const category of leaves) {
      const items = category.assessments.filter(item =>
        !item.title?.toLocaleLowerCase().startsWith("attendance ·")
      );
      const percent = calculateCategoryPercent({
        conversionBase: root.conversionBase ?? 50,
        assessments: items
      });
      const weight = category.id === root.id ? root.weight : root.weight * category.weight / 100;
      if (percent !== null && weight > 0) {
        weighted += percent * weight;
        totalWeight += weight;
      }
    }
    rawEquivalentPercent = totalWeight > 0 ? roundPercent(weighted / totalWeight) : null;
  }

  return {
    rawEquivalentPercent,
    parentWeightedScore: rawEquivalentPercent === null
      ? null
      : roundPercent(rawEquivalentPercent * component.percentage / 100)
  };
}

export function defaultEquivalent(percent: number | null) {
  if (percent === null) return { finalGrade: null, remarks: "Not yet graded" };
  const bands = [98, 95, 92, 89, 86, 83, 80, 77, 75];
  const grades = ["1.00", "1.25", "1.50", "1.75", "2.00", "2.25", "2.50", "2.75", "3.00"];
  const index = bands.findIndex(b => percent >= b);
  return { finalGrade: index < 0 ? "5.00" : grades[index], remarks: percent >= 75 ? "Passed" : "Failed" };
}

export function equivalentFromBands(percent: number | null, bands: Array<{ minPercent: number; finalGrade: string; remarks: string }>) {
  if (percent === null) return { finalGrade: null, remarks: "Not yet graded" };
  const match = [...bands].sort((a, b) => b.minPercent - a.minPercent).find(b => percent >= b.minPercent);
  return match ? { finalGrade: match.finalGrade, remarks: match.remarks } : defaultEquivalent(percent);
}
