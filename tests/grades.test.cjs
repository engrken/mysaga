const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

// Run actual production calculator code without requiring Next.js or a database.
function loadCalculator(name, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, "../src/lib", name + ".ts"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const exports = {};
  new Function("require", "exports", compiled)(id => imports[id], exports);
  return exports;
}
const attendance = loadCalculator("attendance");
const calculatorExports = loadCalculator("grades", { "./attendance": attendance });
const { calculateCategoryPercent, calculateAssessmentBreakdown, calculateGradeBreakdown, calculateFinal, convertRawPercent, normalizeAssessmentRawPoints, expectedChildAllocation, remainingChildAllocation, firstOverallocatedCategoryGroup, categoryAllocationError, scaleGradingTemplateWeights, LECTURE_LAB_GRADING_TEMPLATE, normalizeRemark, gradeRemarkExportCode, isClassRemark, isDroppedRemark, isNumericGradeSuppressedRemark, roundGradeForEquivalency, defaultEquivalent, equivalentFromBands, findEquivalentBand, calculateCategoryHierarchySummaries, CLASS_REMARK_OPTIONS } = calculatorExports;
const scored = (points, maxScore = 100, title = "Exam", remark = null, weight = null) =>
  ({ title, maxScore, weight, scores: [{ points, remark }] });
const pending = (maxScore = 100, title = "Exam", weight = null) =>
  ({ title, maxScore, weight, scores: [] });
const cat = (id, parentId, weight, assessments = [], conversionBase = 100) =>
  ({ id, parentId, weight, assessments, conversionBase });

test("class remarks use one unique canonical dictionary and normalize legacy values", () => {
  assert.deepEqual(CLASS_REMARK_OPTIONS, [
    { label: "PASSED", value: "PASSED" },
    { label: "FAILED", value: "FAILED" },
    { label: "INC", value: "INC" },
    { label: "NP", value: "NP" },
    { label: "DROPPED", value: "DROPPED" }
  ]);
  assert.equal(CLASS_REMARK_OPTIONS.find(option => option.value === "NP")?.label, "NP");
  assert.equal(new Set(CLASS_REMARK_OPTIONS.map(option => option.value)).size, CLASS_REMARK_OPTIONS.length);
  assert.equal(normalizeRemark("INCOMPLETE"), "INC");
  assert.equal(normalizeRemark(" incomplete "), "INC");
  assert.equal(normalizeRemark("inc"), "INC");
  assert.equal(normalizeRemark("NO EXAMINATION PERMIT"), "NP");
  assert.equal(normalizeRemark("NO EXAMINATION PERMIT (NP)"), "NP");
  assert.equal(normalizeRemark("NO PRIVILEGE"), "NO PRIVILEGE", "unsupported labels must not be silently reclassified");
  assert.equal(gradeRemarkExportCode("NO PRIVILEGE"), "NO PRIVILEGE");
  assert.equal(gradeRemarkExportCode("Passed"), "PASSED");
  assert.equal(gradeRemarkExportCode("PASSED"), "PASSED");
  assert.equal(gradeRemarkExportCode("pass"), "PASSED");
  assert.equal(gradeRemarkExportCode("Failed"), "FAIL");
  assert.equal(gradeRemarkExportCode("FAILED"), "FAIL");
  assert.equal(normalizeRemark("NO PERMIT"), "NP");
  assert.equal(gradeRemarkExportCode("NO EXAMINATION PERMIT"), "NP");
  assert.equal(gradeRemarkExportCode("INCOMPLETE"), "INC");
  assert.equal(gradeRemarkExportCode("DROPPED"), "DRP");
  assert.equal(gradeRemarkExportCode("DRP"), "DRP");
  assert.equal(normalizeRemark("DRP"), "DROPPED");
  assert.equal(normalizeRemark("PASS"), "PASSED");
  assert.equal(normalizeRemark("Failed"), "FAILED");
  assert.equal(isClassRemark("INCOMPLETE"), true);
  assert.equal(isClassRemark("inc"), true);
  assert.equal(isClassRemark("ABSENT"), false);
  assert.equal(isDroppedRemark("DROPPED"), true);
  assert.equal(isDroppedRemark("DRP"), true);
  assert.equal(isDroppedRemark("FAILED"), false);
  assert.equal(isDroppedRemark("INC"), false);
  assert.equal(isDroppedRemark("NP"), false);
  assert.equal(isNumericGradeSuppressedRemark("INC"), true);
  assert.equal(isNumericGradeSuppressedRemark("INCOMPLETE"), true);
  assert.equal(isNumericGradeSuppressedRemark("DROPPED"), true);
  assert.equal(isNumericGradeSuppressedRemark("DRP"), true);
  assert.equal(isNumericGradeSuppressedRemark("NP"), false);
  assert.equal(isNumericGradeSuppressedRemark("PASSED"), false);
});

test("grade-equivalency lookup rounds raw percentages to one decimal before default scale thresholds", () => {
  assert.equal(roundGradeForEquivalency(82.96), 83.0);
  assert.equal(defaultEquivalent(82.96).finalGrade, "2.25");
  assert.equal(defaultEquivalent(82.94).finalGrade, "2.50");
  assert.equal(defaultEquivalent(74.95).finalGrade, "3.00");
  assert.equal(defaultEquivalent(74.94).finalGrade, "5.00");
});

test("raw course total retains two decimals while its equivalent uses the rounded one-decimal value", () => {
  const bands = [
    { minPercent: 83.0, finalGrade: "2.25", remarks: "Passed" },
    { minPercent: 80.0, finalGrade: "2.50", remarks: "Passed" },
    { minPercent: 75.0, finalGrade: "3.00", remarks: "Passed" },
    { minPercent: 0.0, finalGrade: "5.00", remarks: "Failed" }
  ];
  const breakdown = calculateGradeBreakdown([cat("course", null, 100, [scored(82.96)], 100)]);
  assert.equal(breakdown.rawTotalPercent, 82.96);
  assert.equal(breakdown.totalPercent, 83.0);
  assert.equal(findEquivalentBand(breakdown.rawTotalPercent, bands)?.finalGrade, "2.25");
  assert.equal(equivalentFromBands(breakdown.rawTotalPercent, bands).finalGrade, "2.25");
});

test("configured school grade bands also compare against the one-decimal rounded percentage", () => {
  const bands = [
    { minPercent: 83.0, finalGrade: "2.25", remarks: "Passed" },
    { minPercent: 80.0, finalGrade: "2.50", remarks: "Passed" },
    { minPercent: 75.0, finalGrade: "3.00", remarks: "Passed" },
    { minPercent: 0.0, finalGrade: "5.00", remarks: "Failed" }
  ];
  assert.equal(findEquivalentBand(82.96, bands)?.finalGrade, "2.25");
  assert.equal(equivalentFromBands(82.96, bands).finalGrade, "2.25");
  assert.equal(equivalentFromBands(82.94, bands).finalGrade, "2.50");
  assert.equal(equivalentFromBands(74.95, bands).finalGrade, "3.00");
  assert.equal(equivalentFromBands(74.94, bands).finalGrade, "5.00");
});

test("transmutation respects school passing base", () => {
  assert.equal(convertRawPercent(70, 70), 79);
  assert.equal(convertRawPercent(50, 50), 75);
  assert.equal(convertRawPercent(100, 70), 100);
});

test("absolute child budgets contribute their configured share of the parent", () => {
  const categories = [
    cat("lecture", null, 60),
    cat("quizzes", "lecture", 15, [scored(70)]),
    cat("other", "lecture", 45, [scored(0)])
  ];
  const breakdown = calculateGradeBreakdown(categories);
  const quiz = breakdown.items.find(item => item.categoryId === "quizzes");
  assert.equal(quiz.courseWeight, 15);
  assert.equal(quiz.earnedCourse, 10.5);
  assert.equal(quiz.withinRootWeight, 25);
  assert.equal(quiz.earnedWithinRoot, 17.5);
  assert.equal(calculateFinal(categories), 10.5);
});

test("absolute category allocation validation requires each child group to equal its parent budget", () => {
  const categories = [
    { id: "lecture", parentId: null, weight: 60 },
    { id: "laboratory", parentId: null, weight: 40 },
    { id: "major", parentId: "lecture", weight: 30 },
    { id: "self", parentId: "lecture", weight: 15 },
    { id: "quizzes", parentId: "lecture", weight: 9 },
    { id: "attendance", parentId: "lecture", weight: 6 },
    { id: "midterm", parentId: "major", weight: 12 },
    { id: "final", parentId: "major", weight: 18 },
    { id: "lab-work", parentId: "laboratory", weight: 40 }
  ];
  assert.equal(categoryAllocationError(categories), null);
  const under = categories.map(category => category.id === "final" ? { ...category, weight: 29.5 } : category);
  assert.deepEqual(categoryAllocationError(under), { parentId: "major", allocated: 29.5, expected: 30 });
  const over = categories.map(category => category.id === "final" ? { ...category, weight: 30.5 } : category);
  assert.deepEqual(categoryAllocationError(over), { parentId: "major", allocated: 30.5, expected: 30 });
});

test("hierarchical Lecture/Laboratory allocations roll up 75/83 to 79.80 without double-counting", () => {
  const categories = [
    cat("lecture", null, 60),
    cat("major", "lecture", 30),
    cat("midterm", "major", 12, [scored(75)]),
    cat("final", "major", 18, [scored(83)]),
    cat("self", "lecture", 15, [scored(92.2)]),
    cat("quiz", "lecture", 9, [scored(92.2)]),
    cat("attendance", "lecture", 6, [scored(92.2)]),
    cat("laboratory", null, 40),
    cat("lab-exam", "laboratory", 20, [scored(100)]),
    cat("lab-exercise", "laboratory", 20, [scored(100)])
  ];

  const breakdown = calculateGradeBreakdown(categories);
  const summaries = calculateCategoryHierarchySummaries(categories, breakdown);
  const byId = new Map(summaries.map(item => [item.categoryId, item]));

  assert.equal(byId.get("major").rawEquivalentPercent, 79.8);
  assert.equal(byId.get("major").weight, 50);
  assert.equal(byId.get("major").weightedEquivalent, 39.9);
  assert.equal(byId.get("lecture").rawEquivalentPercent, 86);
  assert.equal(byId.get("lecture").weightedEquivalent, 51.6);
  assert.equal(byId.get("laboratory").rawEquivalentPercent, 100);
  assert.equal(byId.get("laboratory").weightedEquivalent, 40);
  assert.equal(breakdown.rawTotalPercent, 91.6);
  assert.equal(breakdown.totalPercent, 91.6);
});

test("Major Exam 50% accepts Midterm 20% plus Final 30% and applies the inherited 70% base", () => {
  const categories = [
    cat("lecture", null, 60, [], 70),
    cat("major", "lecture", 30, [], 70),
    cat("midterm", "major", 12, [scored(80)]),
    cat("final", "major", 18, [scored(80)]),
    cat("other", "lecture", 30, [scored(80)], 70)
  ];
  assert.equal(expectedChildAllocation("lecture", categories), 60);
  assert.equal(expectedChildAllocation("major", categories), 50);
  assert.equal(remainingChildAllocation("major", categories), 0);
  assert.equal(firstOverallocatedCategoryGroup(categories), null);

  const result = calculateGradeBreakdown(categories);
  const midterm = result.items.find(item => item.categoryId === "midterm");
  const final = result.items.find(item => item.categoryId === "final");
  assert.equal(midterm.courseWeight, 12);
  assert.equal(final.courseWeight, 18);
  assert.equal(midterm.percent, 86);
  assert.equal(final.percent, 86);
  assert.equal(midterm.earnedCourse, 10.32);
  assert.equal(final.earnedCourse, 15.48);
  assert.equal(result.rawTotalPercent, 51.6);
  assert.deepEqual(
    { raw: result.domains[0].rawEquivalentPercent, weighted: result.domains[0].parentWeightedScore },
    { raw: 86, weighted: 51.6 }
  );
});

test("Final Design 50% normalizes Design 20% and Program Flow 30% within its parent", () => {
  const categories = [
    cat("course", null, 100, [], 70),
    cat("final-design", "course", 50, [], 70),
    cat("design", "final-design", 20, [scored(80)]),
    cat("program-flow", "final-design", 30, [scored(70)]),
    cat("other-course-component", "course", 50, [scored(80)], 70)
  ];

  assert.equal(expectedChildAllocation(null, categories), 100);
  assert.equal(expectedChildAllocation("course", categories), 100);
  assert.equal(expectedChildAllocation("final-design", categories), 50);
  assert.equal(remainingChildAllocation("final-design", categories), 0);
  assert.equal(firstOverallocatedCategoryGroup(categories), null);

  const breakdown = calculateGradeBreakdown(categories);
  const design = breakdown.items.find(item => item.categoryId === "design");
  const programFlow = breakdown.items.find(item => item.categoryId === "program-flow");
  assert.equal(design.courseWeight, 20);
  assert.equal(programFlow.courseWeight, 30);
  assert.equal(design.percent, 86);
  assert.equal(programFlow.percent, 79);
  assert.equal(design.earnedCourse, 17.2);
  assert.equal(programFlow.earnedCourse, 23.7);
  assert.equal(breakdown.domains.find(item => item.categoryId === "course").rawEquivalentPercent, 83.9);
  assert.equal(breakdown.domains.find(item => item.categoryId === "course").parentWeightedScore, 83.9);
  assert.equal(breakdown.rawTotalPercent, 83.9);

  const summaries = calculateCategoryHierarchySummaries(categories, breakdown);
  const byId = new Map(summaries.map(item => [item.categoryId, item]));
  assert.equal(byId.get("design").weightedEquivalent, 34.4);
  assert.equal(byId.get("program-flow").weightedEquivalent, 47.4);
  assert.equal(byId.get("final-design").weightedEquivalent, 40.9);
});

test("three-level course-point allocations total the direct parent at every level", () => {
  const categories = [
    cat("lecture", null, 60),
    cat("major", "lecture", 30),
    cat("prelim", "major", 6, [scored(100)]),
    cat("midterm", "major", 9, [scored(100)]),
    cat("finals", "major", 15, [scored(100)]),
    cat("self", "lecture", 15, [scored(100)]),
    cat("quiz", "lecture", 9, [scored(100)]),
    cat("attendance", "lecture", 6, [scored(null, 1, "Attendance · 2026-11-01", "PRESENT")])
  ];
  assert.equal(expectedChildAllocation("lecture", categories), 60);
  assert.equal(expectedChildAllocation("major", categories), 50);
  assert.equal(remainingChildAllocation("major", categories), 0);
  const result = calculateGradeBreakdown(categories);
  assert.equal(result.items.reduce((sum, item) => sum + item.courseWeight, 0), 60);
  assert.equal(result.rawTotalPercent, 60);
  assert.deepEqual(result.items.map(item => item.courseWeight), [6, 9, 15, 15, 9, 6]);
});

test("combined 60/40 template scales every descendant to course-point weights", () => {
  const scaled = scaleGradingTemplateWeights(LECTURE_LAB_GRADING_TEMPLATE, { lecture: 60, laboratory: 40 });
  assert.deepEqual(scaled.map(category => category.weight), [60, 30, 6, 9, 15, 15, 9, 6, 40, 20, 20]);
  const weight = key => scaled.find(category => category.key === key).weight;
  assert.equal(weight("major-examinations") + weight("self-evaluation") + weight("quizzes-assignments") + weight("attendance-participation"), 60);
  assert.equal(weight("prelim") + weight("midterm") + weight("finals"), 30);
  assert.equal(weight("laboratory-exam") + weight("laboratory-exercise"), 40);
});

test("absolute nested budgets use each immediate parent weight at every depth", () => {
  const categories = [
    cat("lecture", null, 60),
    cat("major", "lecture", 30),
    cat("self", "lecture", 30, [scored(90)]),
    cat("midterm", "major", 12, [scored(75)]),
    cat("final", "major", 18, [scored(83)])
  ];
  const breakdown = calculateGradeBreakdown(categories);
  const summaries = calculateCategoryHierarchySummaries(categories, breakdown);
  const major = summaries.find(item => item.categoryId === "major");
  assert.equal(major.rawEquivalentPercent, 79.8);
  assert.equal(major.weight, 50);
  assert.equal(major.weightedEquivalent, 39.9);
});test("pending subcategories retain their unearned share of the absolute parent budget", () => {
  const categories = [
    cat("course", null, 100),
    cat("major", "course", 50),
    cat("quiz", "course", 50, [scored(90)]),
    cat("midterm", "major", 20, [scored(75)]),
    cat("final", "major", 30, [pending()])
  ];
  const breakdown = calculateGradeBreakdown(categories);
  const summaries = calculateCategoryHierarchySummaries(categories, breakdown);
  const byId = new Map(summaries.map(item => [item.categoryId, item]));
  assert.equal(byId.get("major").rawEquivalentPercent, 30, "75 × 20 / 50; the pending 30-point share remains unearned");
  assert.equal(byId.get("major").weightedEquivalent, 15);
  assert.equal(byId.get("course").rawEquivalentPercent, 60);
  assert.equal(breakdown.items.find(item => item.categoryId === "midterm").courseWeight, 20);
  assert.equal(breakdown.rawTotalPercent, 60);
});
test("absolute Lecture/Laboratory budgets preserve earned grades without runtime normalization", () => {
  const categories = [
    cat("lecture", null, 60, [], 70),
    cat("major", "lecture", 30, [], 70),
    cat("prelim", "major", 6, [scored(80)], 70),
    cat("midterm", "major", 9, [scored(80)], 70),
    cat("finals", "major", 15, [scored(80)], 70),
    cat("self", "lecture", 15, [scored(80)], 70),
    cat("quiz", "lecture", 9, [scored(80)], 70),
    cat("attendance", "lecture", 6, [scored(80)], 70),
    cat("laboratory", null, 40, [], 70),
    cat("lab-exam", "laboratory", 20, [scored(80)], 70),
    cat("lab-work", "laboratory", 20, [scored(80)], 70)
  ];
  assert.equal(expectedChildAllocation("lecture", categories), 60);
  assert.equal(expectedChildAllocation("major", categories), 50);
  assert.equal(expectedChildAllocation("laboratory", categories), 40);
  assert.equal(categoryAllocationError(categories), null);
  const result = calculateGradeBreakdown(categories);
  assert.equal(result.items.reduce((sum, item) => sum + item.courseWeight, 0), 100);
  assert.equal(result.rawTotalPercent, 86);
  assert.equal(result.totalPercent, 86);
});test("Record Scores equivalent uses weight within root while final uses course weight", () => {
  const categories = [
    cat("lecture", null, 60, [], 70),
    cat("major", "lecture", 30, [], 70),
    cat("midterm", "major", 12, [scored(27, 50)]),
    cat("final", "major", 18, [scored(0, 50)]),
    cat("reporter", "lecture", 15, [scored(90, 100)]),
    cat("quiz", "lecture", 9, [scored(30, 100)]),
    cat("attendance", "lecture", 6, [scored(null, 1, "Attendance · 2026-11-01", "PRESENT")])
  ];
  const { items } = calculateGradeBreakdown(categories);
  const midterm = items.find(item => item.categoryId === "midterm");
  const reporter = items.find(item => item.categoryId === "reporter");
  const quiz = items.find(item => item.categoryId === "quiz");
  assert.equal(midterm.percent, 67.8);
  assert.equal(midterm.withinRootWeight, 20);
  assert.equal(midterm.earnedWithinRoot, 13.56);
  assert.equal(midterm.earnedCourse, 8.14);
  assert.equal(reporter.percent, 93);
  assert.equal(reporter.withinRootWeight, 25);
  assert.equal(reporter.earnedWithinRoot, 23.25);
  assert.equal(reporter.earnedCourse, 13.95);
  assert.equal(quiz.percent, 51);
  assert.equal(quiz.withinRootWeight, 15);
  assert.equal(quiz.earnedWithinRoot, 7.65);
  assert.equal(quiz.earnedCourse, 4.59);
});

test("base 70 exams show course contribution after transmutation", () => {
  const categories = [cat("exam", null, 15, [scored(80)], 70)];
  const result = calculateGradeBreakdown(categories);
  assert.equal(result.items[0].percent, 86);
  assert.equal(result.items[0].earnedCourse, 12.9);
  assert.equal(result.totalPercent, 12.9);
});

test("attendance ignores grade-transmutation base and excludes excused dates", () => {
  const assessments = [
    scored(null, 1, "Attendance · 2026-11-01", "PRESENT"),
    scored(null, 1, "Attendance · 2026-11-02", "PRESENT"),
    scored(null, 1, "Attendance · 2026-11-03", "ABSENT"),
    scored(null, 1, "Attendance · 2026-11-04", "EXCUSED")
  ];
  const data = calculateGradeBreakdown([cat("attendance", null, 10, assessments, 70)]);
  assert.equal(data.items[0].percent, 66.67);
  assert.equal(data.items[0].earnedCourse, 6.67);
  assert.equal(data.items[0].excusedItems, 1);
  assert.equal(data.items[0].pendingItems, 0);
});

test("null points with a PENDING marker stay pending and never calculate as a failing zero", () => {
  const pendingAssessment = { title: "Unentered quiz", maxScore: 100, weight: null, scores: [{ points: null, remark: "PENDING" }] };
  const result = calculateGradeBreakdown([cat("tests", null, 25, [pendingAssessment], 100)]);
  assert.equal(calculateCategoryPercent({ conversionBase: 100, assessments: [pendingAssessment] }), null);
  assert.equal(result.items[0].percent, null);
  assert.equal(result.items[0].earnedCourse, null);
  assert.equal(result.items[0].recordedItems, 0);
  assert.equal(result.items[0].pendingItems, 1);
  assert.equal(result.totalPercent, null);
});

test("valid attendance and explicit absence remarks still count as recorded when points are null", () => {
  const attendanceMarks = [
    scored(null, 1, "Attendance · 2026-11-01", "PRESENT"),
    scored(null, 1, "Attendance · 2026-11-02", "ABSENT")
  ];
  const result = calculateGradeBreakdown([cat("attendance", null, 10, attendanceMarks, 50)]);
  assert.equal(result.items[0].recordedItems, 2);
  assert.equal(result.items[0].pendingItems, 0);
  assert.equal(result.totalPercent, 5);
});

test("blank score is pending; recorded zero is not a pending score", () => {
  const items = [scored(100), pending()];
  const first = calculateGradeBreakdown([cat("tests", null, 25, items, 50)]);
  assert.equal(first.items[0].percent, 100);
  assert.equal(first.items[0].earnedCourse, 25);
  assert.equal(first.items[0].pendingItems, 1);
  const second = calculateGradeBreakdown([cat("tests", null, 25, [scored(100), scored(0)], 50)]);
  assert.equal(second.items[0].percent, 75);
  assert.equal(second.items[0].earnedCourse, 18.75);
  assert.equal(second.items[0].pendingItems, 0);
});

test("quick-select status semantics keep DNS and AB in the denominator while EX is omitted", () => {
  const assessments = [
    scored(80, 100, "Quiz A"),
    scored(null, 100, "Quiz B", "ABSENT"),
    scored(null, 100, "Quiz C", "DID_NOT_SUBMIT"),
    scored(null, 100, "Quiz D", "EXCUSED")
  ];
  const result = calculateGradeBreakdown([cat("quizzes", null, 100, assessments, 100)]);
  assert.equal(result.items[0].percent, 26.67);
  assert.equal(result.items[0].recordedItems, 3);
  assert.equal(result.items[0].pendingItems, 0);
  assert.equal(result.items[0].excusedItems, 1);
  assert.equal(result.totalPercent, 26.7);
});

test("EXCUSED is omitted; ABSENT and DID_NOT_SUBMIT are recorded as zero raw marks", () => {
  assert.equal(calculateCategoryPercent({ conversionBase: 100, assessments: [scored(80), scored(null, 100, "Quiz", "EXCUSED")] }), 80);
  assert.equal(calculateCategoryPercent({ conversionBase: 100, assessments: [scored(80), scored(null, 100, "Quiz", "ABSENT")] }), 40);
  assert.equal(calculateCategoryPercent({ conversionBase: 100, assessments: [scored(80), scored(null, 100, "Quiz", "DID_NOT_SUBMIT")] }), 40);
});

test("explicitly weighted questions normalize over recorded and non-excused assessments", () => {
  const quiz = [scored(80, 100, "Quiz A", null, 25), pending(100, "Quiz B", 75)];
  assert.equal(calculateCategoryPercent({ conversionBase: 100, assessments: quiz }), 80);
  assert.equal(calculateCategoryPercent({ conversionBase: 100, assessments: [scored(80,100,"Quiz A",null,25),scored(40,100,"Quiz B",null,75)] }), 50);
});

test("all score cells blank: final is null rather than a failing zero", () => {
  const data = calculateGradeBreakdown([cat("lecture", null, 100, [pending()])]);
  assert.equal(data.totalPercent, null);
  assert.equal(data.items[0].pendingItems, 1);
});

test("displayed earned course parts add to displayed final percent", () => {
  const categories = [
    cat("lecture",null,60),
    cat("major","lecture",50),
    cat("prelim","major",10,[scored(72)]),
    cat("midterm","major",15,[scored(78)]),
    cat("finals","major",25,[scored(91)]),
    cat("self","lecture",25,[scored(65)]),
    cat("quiz","lecture",15,[scored(95)]),
    cat("att","lecture",10,[scored(null,1,"Attendance · 2026-11-06","PRESENT"),scored(null,1,"Attendance · 2026-11-07","ABSENT")],70),
    cat("lab",null,40),
    cat("labexam","lab",50,[scored(77)]),
    cat("labwork","lab",50,[scored(83)])
  ];
  const data = calculateGradeBreakdown(categories);
  assert.equal(data.items.reduce((sum,item)=>sum+item.courseWeight,0),100);
  assert.equal(Math.round((data.items.reduce((sum,item)=>sum+(item.earnedCourse||0),0) + Number.EPSILON)*10)/10, data.totalPercent);
  assert.equal(calculateFinal(categories),data.totalPercent);
});


test("official total rounds to one decimal before final-grade equivalency is applied", () => {
  const result = calculateGradeBreakdown([cat("course", null, 100, [scored(83.75)], 100)]);
  const bands = [
    { minPercent: 83.8, finalGrade: "2.25", remarks: "Passed" },
    { minPercent: 0, finalGrade: "5.00", remarks: "Failed" }
  ];
  assert.equal(result.totalPercent, 83.8);
  assert.deepEqual(equivalentFromBands(result.totalPercent, bands), { finalGrade: "2.25", remarks: "Passed" });
});

test("fully recorded perfect course returns 100 across nested categories", () => {
  const c=[cat("lec",null,60),cat("exam","lec",25,[scored(100)]),cat("quiz","lec",75,[scored(100)]),cat("lab",null,40),cat("experiment","lab",100,[scored(100)])];
  assert.equal(calculateFinal(c),100);
});

test("adding a subcategory uses pending edits, not stale saved category allocations", () => {
  const saved = [
    { id: "laboratory", parentId: null, weight: 100 },
    { id: "periodic", parentId: "laboratory", weight: 50 },
    { id: "midterm", parentId: "periodic", weight: 20 },
    { id: "output", parentId: "periodic", weight: 30 },
    { id: "exercises", parentId: "laboratory", weight: 50 }
  ];
  const edited = saved.map(category => category.id === "exercises" ? { ...category, weight: 15 } : category);
  assert.equal(remainingChildAllocation("laboratory", saved), 0);
  assert.equal(remainingChildAllocation("laboratory", edited), 35);
  assert.equal(expectedChildAllocation("periodic", edited), 50);
  assert.equal(remainingChildAllocation("periodic", edited), 0);
  const withAttendance = [...edited, { id: "attendance", parentId: "laboratory", weight: 10 }];
  assert.equal(remainingChildAllocation("laboratory", withAttendance), 25);
  assert.equal(firstOverallocatedCategoryGroup(withAttendance), null);
  const excessive = [...edited, { id: "attendance", parentId: "laboratory", weight: 36 }];
  assert.deepEqual(firstOverallocatedCategoryGroup(excessive), { parentId: "laboratory", allocated: 101, expected: 100 });
});


test("only the third consecutive late counts as absent", () => {
  const late = date => scored(null, 1, "Attendance · " + date, "LATE");
  const present = date => scored(null, 1, "Attendance · " + date, "PRESENT");
  const first = late("2026-11-11");
  const second = late("2026-11-13");
  const third = late("2026-11-16");
  const fourth = late("2026-11-18");
  assert.equal(calculateCategoryPercent({ assessments: [third, first, second] }), 66.67);
  assert.equal(calculateCategoryPercent({ assessments: [third, first, present("2026-11-12"), second] }), 100);
  assert.equal(calculateCategoryPercent({ assessments: [fourth, third, first, second] }), 75);
  const dates = [first, second, third, fourth].map((item, id) => ({ ...item, id: String(id) }));
  const days = attendance.attendanceDays(dates);
  assert.deepEqual([...attendance.consecutiveLateAbsences(days, () => "LATE")], ["2"]);
  assert.deepEqual([...attendance.consecutiveLateAbsences(days, id => id === "1" ? "EXCUSED" : "LATE")], []);
  const extendedDays = [...days, ["2026-11-20", ["4"]], ["2026-11-23", ["5"]]];
  assert.deepEqual([...attendance.consecutiveLateAbsences(extendedDays, () => "LATE")], ["2", "5"]);
});

test("dropping warning clears when the student returns and a new streak starts at zero", () => {
  const dates = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"];
  const days = dates.map((date, id) => [date, [String(id)]]);
  const marks = ["ABSENT", "ABSENT", "ABSENT"];
  const warning = () => attendance.droppingAbsenceStreak(days,
    id => ({ remark: marks[Number(id)] ?? null, points: null }), new Set());
  assert.deepEqual(warning(), { days: 3, startDate: dates[0], endDate: dates[2], dates: dates.slice(0, 3) });
  marks.push("PRESENT");
  assert.equal(warning(), null);
  marks.push("ABSENT", "ABSENT");
  assert.equal(warning(), null);
  marks.push("ABSENT");
  assert.deepEqual(warning(), { days: 3, startDate: dates[4], endDate: dates[6], dates: dates.slice(4) });
});

test("attendance risk excludes future marks and uses one cutoff for server and browser dates", () => {
  const date = i => `2026-11-${String(i + 1).padStart(2, "0")}`;
  const assessments = Array.from({ length: 23 }, (_, i) => ({
    id: String(i), title: "Attendance · meeting", dueDate: new Date(date(i))
  }));
  const scores = new Map(assessments.map((item, i) => [
    item.id, { remark: i < 4 ? "ABSENT" : "PRESENT", points: null }
  ]));
  const browserAssessments = assessments.map(item => ({ ...item, dueDate: item.dueDate.toISOString() }));
  const serverSummary = attendance.attendanceRiskSummary(assessments, scores, "2026-11-20");
  assert.deepEqual(attendance.attendanceRiskSummary(browserAssessments, scores, "2026-11-20"), serverSummary);
  assert.equal(serverSummary.percent, 20);
  assert.equal(serverSummary.counted, 20);
  assert.equal(attendance.attendanceRiskSummary(assessments, scores, "2026-11-23").percent.toFixed(1), "17.4");
});


test("primary domain summaries return raw equivalents and rounded course-weighted contributions", () => {
  const categories = [
    cat("lecture", null, 60),
    cat("lecture-assessment", "lecture", 60, [scored(71.39)]),
    cat("laboratory", null, 40),
    cat("lab-assessment", "laboratory", 40, [scored(89.5)])
  ];
  const result = calculateGradeBreakdown(categories);
  const lecture = result.domains.find(item => item.categoryId === "lecture");
  const laboratory = result.domains.find(item => item.categoryId === "laboratory");
  assert.deepEqual(
    { raw: lecture.rawEquivalentPercent, weighted: lecture.parentWeightedScore },
    { raw: 71.39, weighted: 42.83 }
  );
  assert.deepEqual(
    { raw: laboratory.rawEquivalentPercent, weighted: laboratory.parentWeightedScore },
    { raw: 89.5, weighted: 35.8 }
  );
  assert.equal(result.totalPercent, 78.6);
  assert.equal(
    Number((lecture.parentWeightedScore + laboratory.parentWeightedScore).toFixed(1)),
    result.totalPercent
  );
});

test("domain summary is null until its primary component has at least one recorded score", () => {
  const result = calculateGradeBreakdown([
    cat("lecture", null, 60),
    cat("lecture-assessment", "lecture", 60, [pending()]),
    cat("lab", null, 40),
    cat("lab-assessment", "lab", 40, [scored(80)])
  ]);
  assert.deepEqual(result.domains.find(item => item.categoryId === "lecture"), {
    categoryId: "lecture", courseWeight: 60, rawEquivalentPercent: null,
    parentWeightedScore: null, recordedItems: 0, pendingItems: 1
  });
  assert.equal(result.domains.find(item => item.categoryId === "lab").parentWeightedScore, 32);
});


test("primary domains with direct assessments retain raw percent before course weighting", () => {
  const result = calculateGradeBreakdown([
    cat("lecture", null, 60, [scored(71.39)]),
    cat("lab", null, 40, [scored(89.5)])
  ]);
  assert.deepEqual(
    result.domains.map(item => [item.rawEquivalentPercent, item.parentWeightedScore]),
    [[71.39, 42.83], [89.5, 35.8]]
  );
  assert.equal(result.totalPercent, 78.6);
});


test("LMS raw points normalize to the linked SAGA assessment maximum", () => {
  assert.equal(normalizeAssessmentRawPoints(12.345, 20), 12.35);
  assert.equal(normalizeAssessmentRawPoints(25, 20), 20);
  assert.equal(normalizeAssessmentRawPoints(-1.234, 20), -1.23, "negative-marking penalties remain intact");
  assert.throws(() => normalizeAssessmentRawPoints(Number.NaN, 20), RangeError);
  assert.throws(() => normalizeAssessmentRawPoints(5, 0), RangeError);
});


test("assessment breakdown exposes raw percentages and weighted equivalents using the category's existing allocation rules", () => {
  const weightedAssessments = [
    scored(40, 50, "Prelim", null, 25),
    scored(30, 50, "Midterm", null, 75),
    pending(50, "Finals", 0)
  ];
  const weighted = calculateAssessmentBreakdown({ conversionBase: 50, assessments: weightedAssessments });
  assert.deepEqual(weighted.map(item => ({
    title: item.title,
    rawPercent: item.rawPercent,
    equivalentPercent: item.equivalentPercent,
    recorded: item.recorded,
    excused: item.excused
  })), [
    { title: "Prelim", rawPercent: 80, equivalentPercent: 22.5, recorded: true, excused: false },
    { title: "Midterm", rawPercent: 60, equivalentPercent: 60, recorded: true, excused: false },
    { title: "Finals", rawPercent: null, equivalentPercent: null, recorded: false, excused: false }
  ]);
  assert.equal(calculateCategoryPercent({ conversionBase: 50, assessments: weightedAssessments }), 82.5);

  const pointsWeighted = calculateAssessmentBreakdown({
    conversionBase: 100,
    assessments: [scored(8, 10, "Quiz"), scored(18, 20, "Exam")]
  });
  assert.deepEqual(pointsWeighted.map(item => item.rawPercent), [80, 90]);
  assert.deepEqual(pointsWeighted.map(item => item.equivalentPercent), [26.67, 60]);

  const excused = calculateAssessmentBreakdown({
    conversionBase: 100,
    assessments: [scored(10, 10, "Quiz", null), scored(null, 10, "Make-up", "EXCUSED")]
  });
  assert.equal(excused[0].equivalentPercent, 100);
  assert.equal(excused[1].rawPercent, null);
  assert.equal(excused[1].equivalentPercent, null);
  assert.equal(excused[1].excused, true);
});


test("course grade uses absolute child budgets and applies ancestors once", () => {
  const categories = [
    cat("lecture", null, 60),
    cat("laboratory", null, 40),
    cat("major", "lecture", 30),
    cat("quizzes", "lecture", 15, [scored(100)]),
    cat("activities", "lecture", 9, [scored(100)]),
    cat("attendance", "lecture", 6, [scored(100)]),
    cat("midterm", "major", 12, [scored(80)], 70),
    cat("finals", "major", 18, [scored(60)], 70),
    cat("lab-work", "laboratory", 40, [scored(100)])
  ];

  const byId = new Map(categories.map(category => [category.id, category]));
  assert.equal(byId.get("major").weight, 50, "Major Examinations uses 30 of Lecture's 60-point allocation");
  assert.equal(byId.get("midterm").weight, 20);
  assert.equal(byId.get("finals").weight, 30);
  assert.equal(byId.get("midterm").conversionBase, 70, "the existing equivalent base remains unchanged");
  assert.equal(categoryAllocationError(categories), null);

  const breakdown = calculateGradeBreakdown(categories);
  const contributions = new Map(breakdown.items.map(item => [item.categoryId, item.courseWeight]));
  assert.equal(contributions.get("midterm"), 12, "60% Lecture × 50% Major Examinations × 40% Midterm");
  assert.equal(contributions.get("finals"), 18, "60% Lecture × 50% Major Examinations × 60% Finals");
  assert.equal(contributions.get("quizzes"), 15);
  assert.equal(contributions.get("activities"), 9);
  assert.equal(contributions.get("attendance"), 6);
  assert.equal(contributions.get("lab-work"), 40);
  assert.equal(breakdown.totalPercent, 90.4);

  const summaries = new Map(calculateCategoryHierarchySummaries(categories, breakdown).map(item => [item.categoryId, item]));
  assert.equal(summaries.get("major").rawEquivalentPercent, 68);
  assert.equal(summaries.get("major").weightedEquivalent, 34, "Major Examinations contributes 50% of Lecture's 60-point allocation");
  assert.equal(summaries.get("lecture").rawEquivalentPercent, 84);
  assert.equal(summaries.get("lecture").weightedEquivalent, 50.4, "Lecture contributes 60% to the course exactly once");
});


test("Final Design subcategories allocate the 50-point parent budget, not 100", () => {
  const categories = [
    cat("final-design", null, 50),
    cat("design", "final-design", 20, [scored(80)]),
    cat("program-flow", "final-design", 30, [scored(70)]),
    cat("prototype", null, 25, [scored(90)]),
    cat("activities", null, 15, [scored(90)]),
    cat("attendance", null, 10, [scored(90)])
  ];
  assert.equal(expectedChildAllocation("final-design", categories), 50);
  assert.equal(remainingChildAllocation("final-design", categories), 0);
  assert.equal(categoryAllocationError(categories), null);
  const breakdown = calculateGradeBreakdown(categories);
  assert.deepEqual(
    breakdown.items.filter(item => ["design", "program-flow"].includes(item.categoryId)).map(item => item.courseWeight),
    [20, 30]
  );
});

test("intermediate category summaries roll up descendants exactly once using the configured allocation", () => {
  const categories = [
    { id: "lecture", parentId: null, weight: 60 },
    { id: "major", parentId: "lecture", weight: 30 },
    { id: "prelim", parentId: "major", weight: 6 },
    { id: "midterm", parentId: "major", weight: 9 },
    { id: "finals", parentId: "major", weight: 15 },
    { id: "activities", parentId: "lecture", weight: 30 }
  ];
  const calculation = [
    cat("lecture", null, 60),
    cat("major", "lecture", 30),
    cat("prelim", "major", 6, [scored(40, 50, "Prelim")]),
    cat("midterm", "major", 9, [scored(30, 50, "Midterm")]),
    cat("finals", "major", 15, [scored(45, 50, "Finals")]),
    cat("activities", "lecture", 30), [scored(45, 50, "Activities")])
  ];
  const breakdown = calculateGradeBreakdown(calculation);
  const summaries = calculateCategoryHierarchySummaries(categories, breakdown);
  const byId = new Map(summaries.map(item => [item.categoryId, item]));
  assert.equal(byId.get("major").rawEquivalentPercent, 79);
  assert.equal(byId.get("major").weightedEquivalent, 39.5);
  assert.equal(byId.get("lecture").rawEquivalentPercent, 84.5);
  assert.equal(byId.get("lecture").weightedEquivalent, 50.7);
  assert.equal(byId.get("prelim").rawEquivalentPercent, 80);
  assert.equal(byId.get("prelim").weightedEquivalent, 16);
});
