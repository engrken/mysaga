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

/** True only for the canonical dropped status. */
export function isDroppedRemark(remark: string | null | undefined): boolean {
  return normalizeRemark(remark) === "DROPPED";
}

/** INC and DROPPED records do not display a numeric Total Grade or grade equivalent. */
export function isNumericGradeSuppressedRemark(remark: string | null | undefined): boolean {
  const normalized = normalizeRemark(remark);
  return normalized === "INC" || normalized === "DROPPED";
}

export type ClassAnalyticsEnrollment = {
  finalPercent: number | null;
  remarks: string | null;
};

export type ClassAnalyticsBand = { label: string; count: number };

/**
 * Build mutually exclusive class-level grade counts from computed course
 * percentages. Legacy class remarks are normalized before deciding whether
 * a row is eligible for numeric analytics.
 */
export function buildClassAnalyticsSummary<T extends ClassAnalyticsEnrollment>(
  enrollments: readonly T[],
  attendanceDanger = 0
) {
  const graded = enrollments.filter(enrollment =>
    enrollment.finalPercent !== null
    && Number.isFinite(enrollment.finalPercent)
    && !["INC", "NP", "DROPPED"].includes(normalizeRemark(enrollment.remarks))
  );
  const average = graded.length
    ? graded.reduce((sum, enrollment) => sum + (enrollment.finalPercent ?? 0), 0) / graded.length
    : null;
  const bands: ClassAnalyticsBand[] = [
    { label: "90–100%", count: 0 },
    { label: "75–89%", count: 0 },
    { label: "60–74%", count: 0 },
    { label: "Below 60%", count: 0 }
  ];
  for (const enrollment of graded) {
    const score = enrollment.finalPercent ?? 0;
    bands[score >= 90 ? 0 : score >= 75 ? 1 : score >= 60 ? 2 : 3].count++;
  }
  return {
    graded,
    average,
    passing: graded.filter(enrollment => (enrollment.finalPercent ?? 0) >= 75).length,
    atRisk: graded.filter(enrollment => (enrollment.finalPercent ?? 0) >= 60 && (enrollment.finalPercent ?? 0) < 75).length,
    failing: graded.filter(enrollment => (enrollment.finalPercent ?? 0) < 60).length,
    attendanceDanger: Math.max(0, Math.trunc(attendanceDanger)),
    leader: [...graded].sort((a, b) => (b.finalPercent ?? 0) - (a.finalPercent ?? 0))[0] || null,
    bands
  };
}

/** Root category weights are course percentage points. Direct children of a
 * root divide that root's score using a 100-point scale. At deeper levels,
 * children are allocated percentage points from their immediate parent's
 * configured weight. */
export type GradeAllocationCategory = { id: string; parentId?: string | null; weight: number };

/** Root siblings total 100 course points. Direct children of a root total
 * 100 points within that root; deeper child groups total their parent's
 * configured weight. Values are validated, never normalized at runtime.
 */
export function categoryAllocationError(
  categories: GradeAllocationCategory[],
  tolerance = 0.01
): { parentId: string | null; allocated: number; expected: number } | null {
  const parentIds = new Set(categories.map(category => category.parentId ?? null));
  for (const parentId of parentIds) {
    const siblings = categories.filter(category => (category.parentId ?? null) === parentId);
    const allocated = siblings.reduce((sum, category) => sum + category.weight, 0);
    const expected = expectedChildAllocation(parentId, categories);
    if (Math.abs(allocated - expected) > tolerance) return { parentId, allocated, expected };
  }
  return null;
}

export function expectedChildAllocation(parentId: string | null, categories: GradeAllocationCategory[]) {
  if (!parentId) return 100;
  const parent = categories.find(category => category.id === parentId);
  return parent?.parentId ? parent.weight : 100;
}

/**
 * Resolve each leaf category's effective share of the course using the same
 * validated allocation budgets as the grade calculator. This is presentation
 * metadata only; it does not calculate or alter a student's grade.
 */
export function calculateEffectiveCategoryCourseWeights(categories: GradeAllocationCategory[]) {
  const byId = new Map(categories.map(category => [category.id, category]));
  const childrenByParent = new Map<string, GradeAllocationCategory[]>();
  for (const category of categories) {
    if (!category.parentId) continue;
    const siblings = childrenByParent.get(category.parentId) ?? [];
    siblings.push(category);
    childrenByParent.set(category.parentId, siblings);
  }

  const effectiveWeights = new Map<string, number>();
  const assign = (categoryId: string, courseWeight: number, ancestors = new Set<string>()) => {
    if (ancestors.has(categoryId)) return;
    const category = byId.get(categoryId);
    if (!category) return;
    const children = childrenByParent.get(categoryId) ?? [];
    if (!children.length) {
      effectiveWeights.set(categoryId, roundPercent(courseWeight));
      return;
    }

    const allocationBudget = category.parentId ? category.weight : 100;
    if (!Number.isFinite(allocationBudget) || allocationBudget <= 0) return;
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(categoryId);
    for (const child of children) {
      assign(child.id, courseWeight * child.weight / allocationBudget, nextAncestors);
    }
  };

  for (const root of categories.filter(category => !category.parentId)) {
    assign(root.id, root.weight);
  }
  return effectiveWeights;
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

/** Preset descendants use the configured allocation points of their
 * immediate parent. Root child groups total 100; deeper groups total the
 * parent's weight. */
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

/** Lecture-only classes use the same parent-budget allocation rules, with Lecture at 100% of the course. */
export const LECTURE_ONLY_GRADING_TEMPLATE = LECTURE_LAB_GRADING_TEMPLATE
  .filter(category => category.key !== "laboratory" && category.parentKey !== "laboratory")
  .map(category => category.key === "lecture" ? { ...category, weight: 100 } : category);

/** Laboratory-only classes use Laboratory as the 100% course component. */
export const LABORATORY_ONLY_GRADING_TEMPLATE = LECTURE_LAB_GRADING_TEMPLATE
  .filter(category => category.key === "laboratory" || category.parentKey === "laboratory")
  .map(category => category.key === "laboratory" ? { ...category, weight: 100 } : category);

export type GradeTemplateWeight = { key: string; parentKey: string | null; name: string; weight: number };

export function scaleGradingTemplateWeights(
  template: readonly GradeTemplateWeight[],
  rootWeights: Record<string, number>
): GradeTemplateWeight[] {
  return template.map(category => category.parentKey
    ? { ...category }
    : { ...category, weight: rootWeights[category.key] ?? category.weight });
}

export const SAMPLE_GRADE_BANDS = [
  { minPercent: 98, finalGrade: "1.00", remarks: "Passed" }, { minPercent: 95, finalGrade: "1.25", remarks: "Passed" },
  { minPercent: 92, finalGrade: "1.50", remarks: "Passed" }, { minPercent: 89, finalGrade: "1.75", remarks: "Passed" },
  { minPercent: 86, finalGrade: "2.00", remarks: "Passed" }, { minPercent: 83, finalGrade: "2.25", remarks: "Passed" },
  { minPercent: 80, finalGrade: "2.50", remarks: "Passed" }, { minPercent: 77, finalGrade: "2.75", remarks: "Passed" },
  { minPercent: 75, finalGrade: "3.00", remarks: "Passed" }, { minPercent: 0, finalGrade: "5.00", remarks: "Failed" }
];

export type GradeCalculationCategory = {
  id: string;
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
/** Round only the percentage used for final-grade equivalency to the nearest whole number. */
export function roundGradeForEquivalency(rawGrade: number): number {
  return Math.round(rawGrade + Number.EPSILON);
}
/** Retain one-decimal precision for compact summary displays, separately from FG equivalency. */
const roundTotalGrade = (rawGrade: number): number =>
  Math.round((rawGrade + Number.EPSILON) * 10) / 10;

/** Normalize raw earned points before persisting an LMS assessment into the
 * official SAGA Score table. The assessment maximum is a hard upper bound;
 * negative-marking penalties remain intact and are rounded consistently with
 * the gradebook's category contributions.
 */
export function normalizeAssessmentRawPoints(points: number, maxScore: number) {
  if (!Number.isFinite(points) || !Number.isFinite(maxScore) || maxScore <= 0) {
    throw new RangeError("Assessment points and maximum score must be finite, with a positive maximum.");
  }
  return roundPercent(Math.min(points, maxScore));
}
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

export type AssessmentGradeBreakdown = {
  title?: string;
  rawPercent: number | null;
  equivalentPercent: number | null;
  recorded: boolean;
  excused: boolean;
};

/**
 * Break an assessment category into the same raw percentages and weighted
 * converted contributions used by calculateCategoryPercent. The component
 * equivalents add up to the category's Total Raw (subject only to display
 * rounding), so they can be shown without changing the grading formula.
 */
export function calculateAssessmentBreakdown(
  category: Pick<GradeCalculationCategory, "conversionBase" | "assessments">
): AssessmentGradeBreakdown[] {
  const assessments = category.assessments;
  const converted = convertedLateAssessments(assessments);
  const active = assessments.filter(assessment => !isExcused(assessment) && isRecorded(assessment));
  const isAttendance = assessments.length > 0 && assessments.every(item => isAttendanceItem(item.title));
  const base = isAttendance ? 100 : category.conversionBase ?? 50;
  const hasExplicitWeights = assessments.some(assessment => assessment.weight !== null && assessment.weight !== undefined);
  const denominator = hasExplicitWeights
    ? active.reduce((sum, assessment) => sum + (assessment.weight ?? 0), 0)
    : active.reduce((sum, assessment) => sum + assessment.maxScore, 0);

  const rawPoints = (assessment: GradeAssessment) => {
    const score = assessment.scores[0];
    const remark = scoreRemark(assessment);
    if (remark === "LATE" && isAttendanceItem(assessment.title)) return converted.has(assessment) ? 0 : assessment.maxScore;
    return remark === "PRESENT" ? assessment.maxScore :
      remark === "ABSENT" || remark === "DID_NOT_SUBMIT" ? 0 : score?.points ?? 0;
  };

  return assessments.map(assessment => {
    const excused = isExcused(assessment);
    const recorded = isRecorded(assessment);
    if (!recorded || excused || denominator <= 0 || assessment.maxScore <= 0) {
      return { title: assessment.title, rawPercent: null, equivalentPercent: null, recorded, excused };
    }
    const rawValuePercent = rawPoints(assessment) / assessment.maxScore * 100;
    const rawPercent = roundPercent(rawValuePercent);
    const allocation = hasExplicitWeights ? assessment.weight ?? 0 : assessment.maxScore;
    const equivalentPercent = roundPercent(convertRawPercent(rawValuePercent, base) * allocation / denominator);
    return { title: assessment.title, rawPercent, equivalentPercent, recorded, excused };
  });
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
 * Root weights are course percentage points. Direct root children divide a
 * 100-point parent score; deeper children divide their immediate parent's
 * configured allocation. Effective course weights are calculated recursively.
 *
 * Category contributions and the raw course total retain 2-decimal precision.
 * A separate one-decimal summary metric remains for compact displays; FG
 * equivalency uses the raw total rounded directly to the nearest whole number.
 */
export function calculateGradeBreakdown(categories: GradeCalculationCategory[]) {
  const allocationCategories = categories.map(category => ({ ...category }));
  const byId = new Map(allocationCategories.map(category => [category.id, category]));
  const withChildren = new Set(allocationCategories.filter(category => category.parentId).map(category => category.parentId));
  const items: GradeContribution[] = [];
  const converted = convertedLateAssessments(allocationCategories.flatMap(category => category.assessments));
  for (const category of allocationCategories) {
    if (withChildren.has(category.id)) continue;
    let root = category;
    const visited = new Set([category.id]);
    let valid = true;
    while (root.parentId) {
      const parentId = root.parentId;
      const parent = byId.get(parentId);
      if (visited.has(parentId) || !parent) { valid = false; break; }
      visited.add(parentId);
      root = parent;
    }
    if (!valid) continue;
    const withinRootWeight = category.parentId ? roundPercent(category.weight) : 100;
    const courseWeight = category.parentId
      ? roundPercent(category.weight)
      : roundPercent(root.weight);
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
  const itemByCategory = new Map(items.map(item => [item.categoryId, item]));
  const rawCache = new Map<string, number | null>();
  const rawFor = (categoryId: string, ancestors = new Set<string>()): number | null => {
    if (rawCache.has(categoryId)) return rawCache.get(categoryId) ?? null;
    if (ancestors.has(categoryId)) return null;
    const children = allocationCategories.filter(category => category.parentId === categoryId);
    if (!children.length) {
      const value = itemByCategory.get(categoryId)?.percent ?? null;
      rawCache.set(categoryId, value);
      return value;
    }
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(categoryId);
    const recordedChildren = children.map(child => ({ child, raw: rawFor(child.id, nextAncestors) }))
      .filter(item => item.raw !== null);
    const parent = byId.get(categoryId);
    const allocationBudget = parent?.parentId ? parent.weight : 100;
    const value = parent && allocationBudget > 0 && recordedChildren.length
      ? roundPercent(recordedChildren.reduce((sum, item) => sum + (item.raw ?? 0) * item.child.weight, 0) / allocationBudget)
      : null;
    rawCache.set(categoryId, value);
    return value;
  };
  const effectiveWeights = new Map<string, { courseWeight: number; withinRootWeight: number }>();
  const assignRecordedWeights = (categoryId: string, courseWeight: number, withinRootWeight: number, ancestors = new Set<string>()) => {
    if (ancestors.has(categoryId)) return;
    const children = allocationCategories.filter(category => category.parentId === categoryId);
    if (!children.length) {
      const item = itemByCategory.get(categoryId);
      if (item?.percent !== null && item?.percent !== undefined) {
        effectiveWeights.set(categoryId, { courseWeight, withinRootWeight });
      }
      return;
    }
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(categoryId);
    const recordedChildren = children.filter(child => rawFor(child.id, nextAncestors) !== null);
    const parent = byId.get(categoryId);
    if (!parent) return;
    const allocationBudget = parent.parentId ? parent.weight : 100;
    if (allocationBudget <= 0) return;
    for (const child of recordedChildren) {
      const share = child.weight / allocationBudget;
      assignRecordedWeights(child.id, courseWeight * share, withinRootWeight * share, nextAncestors);
    }
  };
  for (const root of allocationCategories.filter(category => !category.parentId)) {
    assignRecordedWeights(root.id, root.weight, 100);
  }
  for (const item of items) {
    const effective = effectiveWeights.get(item.categoryId);
    if (!effective) continue;
    item.courseWeight = roundPercent(effective.courseWeight);
    item.withinRootWeight = roundPercent(effective.withinRootWeight);
    item.earnedCourse = item.percent === null ? null : roundPercent(item.percent * effective.courseWeight / 100);
    item.earnedWithinRoot = item.percent === null ? null : roundPercent(item.percent * effective.withinRootWeight / 100);
  }
  const descendantsByRoot = (rootId: string) => {
    const descendants = new Set([rootId]);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const category of allocationCategories) {
        if (category.parentId && descendants.has(category.parentId) && !descendants.has(category.id)) {
          descendants.add(category.id);
          expanded = true;
        }
      }
    }
    return descendants;
  };
  const domains = allocationCategories.filter(category => !category.parentId).map(root => {
    const descendants = descendantsByRoot(root.id);
    const contributions = items.filter(item => descendants.has(item.categoryId));
    const rawEquivalentPercent = rawFor(root.id);
    const parentWeightedScore = rawEquivalentPercent === null
      ? null
      : roundPercent(rawEquivalentPercent * root.weight / 100);
    return {
      categoryId: root.id,
      courseWeight: roundPercent(root.weight),
      rawEquivalentPercent,
      parentWeightedScore,
      recordedItems: contributions.reduce((sum, item) => sum + item.recordedItems, 0),
      pendingItems: contributions.reduce((sum, item) => sum + item.pendingItems, 0)
    };
  });
  const recordedDomains = domains.filter(domain => domain.parentWeightedScore !== null);
  const rawTotalPercent = recordedDomains.length
    ? roundPercent(recordedDomains.reduce((total, domain) => total + (domain.parentWeightedScore ?? 0), 0))
    : null;
  return {
    items,
    domains,
    rawTotalPercent,
    // Keep the legacy one-decimal summary for compact displays; FG lookup uses rawTotalPercent.
    totalPercent: rawTotalPercent === null ? null : roundTotalGrade(rawTotalPercent)
  };
}

export type GradeCategoryHierarchySummary = {
  categoryId: string;
  rawEquivalentPercent: number | null;
  /** Root: course contribution. Nested: allocated contribution within the immediate parent's score. */
  weightedEquivalent: number | null;
  /** Configured course or parent allocation points. */
  weight: number;
};

/**
 * Aggregate leaf grade percentages through the category tree. Direct children
 * of a root divide a 100-point root score; deeper children divide their
 * immediate parent's configured allocation. Root course weights apply once.
 */
export function calculateCategoryHierarchySummaries(
  categories: Array<Pick<GradeCalculationCategory, "id" | "parentId" | "weight">>,
  breakdown: ReturnType<typeof calculateGradeBreakdown>
): GradeCategoryHierarchySummary[] {
  const allocationCategories = categories.map(category => ({ ...category }));
  const byId = new Map(allocationCategories.map(category => [category.id, category]));
  const children = new Map<string, typeof allocationCategories>();
  for (const category of allocationCategories) {
    if (!category.parentId) continue;
    const siblings = children.get(category.parentId) ?? [];
    siblings.push(category);
    children.set(category.parentId, siblings);
  }
  const leafItems = new Map(breakdown.items.map(item => [item.categoryId, item]));
  const domainItems = new Map(breakdown.domains.map(item => [item.categoryId, item]));
  const cache = new Map<string, number | null>();
  const rawFor = (categoryId: string, ancestors = new Set<string>()): number | null => {
    if (cache.has(categoryId)) return cache.get(categoryId) ?? null;
    if (ancestors.has(categoryId)) return null;
    const category = byId.get(categoryId);
    if (!category) return null;
    const descendants = children.get(categoryId) ?? [];
    if (!descendants.length) {
      const value = leafItems.get(categoryId)?.percent ?? null;
      cache.set(categoryId, value);
      return value;
    }
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(categoryId);
    let earned = 0;
    let hasRecordedChild = false;
    for (const child of descendants) {
      const childRaw = rawFor(child.id, nextAncestors);
      if (childRaw === null) continue;
      earned += childRaw * child.weight;
      hasRecordedChild = true;
    }
    const parent = byId.get(categoryId);
    const allocationBudget = parent?.parentId ? parent.weight : 100;
    const value = hasRecordedChild && allocationBudget > 0
      ? roundPercent(earned / allocationBudget)
      : null;
    cache.set(categoryId, value);
    return value;
  };

  return allocationCategories.map(category => {
    if (!category.parentId) {
      const domain = domainItems.get(category.id);
      return {
        categoryId: category.id,
        rawEquivalentPercent: domain?.rawEquivalentPercent ?? null,
        weightedEquivalent: domain?.parentWeightedScore ?? null,
        weight: category.weight
      };
    }
    const rawEquivalentPercent = rawFor(category.id);
    const weight = category.weight;
    return {
      categoryId: category.id,
      rawEquivalentPercent,
      // Nested categories contribute their relative share of their immediate parent.
      weightedEquivalent: rawEquivalentPercent === null
        ? null
        : roundPercent(rawEquivalentPercent * category.weight / (byId.get(category.parentId)?.parentId ? byId.get(category.parentId)!.weight : 100)),
      weight
    };
  });
}

export function calculateFinal(categories: GradeCalculationCategory[]) {
  return calculateGradeBreakdown(categories).totalPercent;
}

export type GradeEquivalentBand = { minPercent: number; finalGrade: string; remarks: string };

/** Finds a school's configured grade band after rounding the raw percentage to the nearest whole number. */
export function findEquivalentBand(percent: number | null, bands: GradeEquivalentBand[]): GradeEquivalentBand | null {
  if (percent === null) return null;
  const roundedGrade = roundGradeForEquivalency(percent);
  return [...bands].sort((a, b) => b.minPercent - a.minPercent).find(band => roundedGrade >= band.minPercent) ?? null;
}

/** Default 100-point transmutation scale. Thresholds are evaluated after nearest-whole-number rounding. */
export function defaultEquivalent(percent: number | null) {
  if (percent === null) return { finalGrade: null, remarks: "Not yet graded" };
  const roundedGrade = roundGradeForEquivalency(percent);
  const bands = [98.0, 95.0, 92.0, 89.0, 86.0, 83.0, 80.0, 77.0, 75.0];
  const grades = ["1.00", "1.25", "1.50", "1.75", "2.00", "2.25", "2.50", "2.75", "3.00"];
  const index = bands.findIndex(minPercent => roundedGrade >= minPercent);
  return { finalGrade: index < 0 ? "5.00" : grades[index], remarks: roundedGrade >= 75.0 ? "Passed" : "Failed" };
}

/** Applies configured school thresholds after nearest-whole-number rounding of the raw percentage. */
export function equivalentFromBands(percent: number | null, bands: GradeEquivalentBand[]) {
  if (percent === null) return { finalGrade: null, remarks: "Not yet graded" };
  const roundedGrade = roundGradeForEquivalency(percent);
  const match = findEquivalentBand(roundedGrade, bands);
  return match ? { finalGrade: match.finalGrade, remarks: match.remarks } : defaultEquivalent(roundedGrade);
}
