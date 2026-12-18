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
const { attendanceAlertLevel } = attendance;
const calculatorExports = loadCalculator("grades", { "./attendance": attendance });
const { calculateCategoryPercent, calculateAssessmentBreakdown, calculateGradeBreakdown, calculateFinal, convertRawPercent, normalizeAssessmentRawPoints, expectedChildAllocation, remainingChildAllocation, firstOverallocatedCategoryGroup, categoryAllocationError, scaleGradingTemplateWeights, LECTURE_LAB_GRADING_TEMPLATE, normalizeRemark, gradeRemarkExportCode, isClassRemark, isDroppedRemark, isNumericGradeSuppressedRemark, buildClassAnalyticsSummary, roundGradeForEquivalency, defaultEquivalent, equivalentFromBands, findEquivalentBand, calculateCategoryHierarchySummaries, calculateEffectiveCategoryCourseWeights, CLASS_REMARK_OPTIONS } = calculatorExports;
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

test("grade-equivalency lookup rounds raw percentages to the nearest whole number before default scale thresholds", () => {
  assert.equal(roundGradeForEquivalency(82.96), 83);
  assert.equal(roundGradeForEquivalency(82.49), 82);
  assert.equal(roundGradeForEquivalency(82.5), 83);
  assert.equal(roundGradeForEquivalency(74.49), 74);
  assert.equal(roundGradeForEquivalency(74.5), 75);
  assert.equal(defaultEquivalent(82.49).finalGrade, "2.50");
  assert.equal(defaultEquivalent(82.5).finalGrade, "2.25");
  assert.equal(defaultEquivalent(74.49).finalGrade, "5.00");
  assert.equal(defaultEquivalent(74.5).finalGrade, "3.00");
});

test("raw course total remains two decimals while FG conversion rounds directly to a whole number", () => {
  const bands = [
    { minPercent: 83, finalGrade: "2.25", remarks: "Passed" },
    { minPercent: 80, finalGrade: "2.50", remarks: "Passed" },
    { minPercent: 75, finalGrade: "3.00", remarks: "Passed" },
    { minPercent: 0, finalGrade: "5.00", remarks: "Failed" }
  ];
  const categories = [cat("course", null, 100, [scored(82.49)], 100)];
  const breakdown = calculateGradeBreakdown(categories);
  assert.equal(breakdown.rawTotalPercent, 82.49);
  assert.equal(breakdown.totalPercent, 82.5, "the existing summary metric remains separate");
  assert.equal(findEquivalentBand(breakdown.rawTotalPercent, bands)?.finalGrade, "2.50");
  assert.equal(equivalentFromBands(breakdown.rawTotalPercent, bands).finalGrade, "2.50");
  assert.equal(equivalentFromBands(82.5, bands).finalGrade, "2.25", "82.50 rounds to 83 for FG conversion");
});

test("configured school grade bands compare against the nearest whole-number raw percentage", () => {
  const bands = [
    { minPercent: 83, finalGrade: "2.25", remarks: "Passed" },
    { minPercent: 80, finalGrade: "2.50", remarks: "Passed" },
    { minPercent: 75, finalGrade: "3.00", remarks: "Passed" },
    { minPercent: 0, finalGrade: "5.00", remarks: "Failed" }
  ];
  assert.equal(findEquivalentBand(82.96, bands)?.finalGrade, "2.25");
  assert.equal(equivalentFromBands(82.49, bands).finalGrade, "2.50");
  assert.equal(equivalentFromBands(82.5, bands).finalGrade, "2.25");
  assert.equal(equivalentFromBands(74.49, bands).finalGrade, "5.00");
  assert.equal(equivalentFromBands(74.5, bands).finalGrade, "3.00");
});

test("transmutation respects school passing base", () => {
  assert.equal(convertRawPercent(70, 70), 79);
  assert.equal(convertRawPercent(50, 50), 75);
  assert.equal(convertRawPercent(100, 70), 100);
});

test("relative child input weights contribute their share of the parent's course allocation", () => {
 const categories=[cat("lecture",null,60),cat("quizzes","lecture",25,[scored(70)]),cat("other","lecture",75,[scored(0)])];
 const result=calculateGradeBreakdown(categories), quiz=result.items.find(x=>x.categoryId==="quizzes");
 assert.equal(quiz.courseWeight,15);assert.equal(quiz.earnedCourse,10.5);assert.equal(quiz.withinRootWeight,25);assert.equal(quiz.earnedWithinRoot,17.5);assert.equal(calculateFinal(categories),10.5);
});

test("root children use a 100-point budget and deeper children use the parent allocation",()=>{
 const categories=[{id:"lecture",parentId:null,weight:60},{id:"laboratory",parentId:null,weight:40},{id:"major",parentId:"lecture",weight:50},{id:"self",parentId:"lecture",weight:25},{id:"quizzes",parentId:"lecture",weight:15},{id:"attendance",parentId:"lecture",weight:10},{id:"midterm",parentId:"major",weight:20},{id:"final",parentId:"major",weight:30},{id:"lab-work",parentId:"laboratory",weight:100}];
 assert.equal(categoryAllocationError(categories),null);
 assert.deepEqual(categoryAllocationError(categories.map(x=>x.id==="final"?{...x,weight:29.5}:x)),{parentId:"major",allocated:49.5,expected:50});
 assert.deepEqual(categoryAllocationError(categories.map(x=>x.id==="final"?{...x,weight:30.5}:x)),{parentId:"major",allocated:50.5,expected:50});
});

test("hierarchical parent allocations roll up without double-counting",()=>{
 const categories=[cat("lecture",null,60),cat("major","lecture",50),cat("midterm","major",20,[scored(75)]),cat("final","major",30,[scored(83)]),cat("self","lecture",25,[scored(92.2)]),cat("quiz","lecture",15,[scored(92.2)]),cat("attendance","lecture",10,[scored(92.2)]),cat("laboratory",null,40),cat("lab-exam","laboratory",50,[scored(100)]),cat("lab-exercise","laboratory",50,[scored(100)])];
 const breakdown=calculateGradeBreakdown(categories), byId=new Map(calculateCategoryHierarchySummaries(categories,breakdown).map(x=>[x.categoryId,x]));
 assert.equal(byId.get("major").rawEquivalentPercent,79.8);assert.equal(byId.get("major").weight,50);assert.equal(byId.get("major").weightedEquivalent,39.9);
 assert.equal(byId.get("lecture").rawEquivalentPercent,86);assert.equal(byId.get("lecture").weightedEquivalent,51.6);assert.equal(byId.get("laboratory").rawEquivalentPercent,100);assert.equal(byId.get("laboratory").weightedEquivalent,40);
 assert.equal(breakdown.rawTotalPercent,91.6);assert.equal(breakdown.totalPercent,91.6);
});

test("Major Examinations child allocations total the configured parent budget",()=>{
 const categories=[cat("lecture",null,60,[],70),cat("major","lecture",50,[],70),cat("midterm","major",20,[scored(80)]),cat("final","major",30,[scored(80)]),cat("other","lecture",50,[scored(80)],70)];
 assert.equal(expectedChildAllocation("lecture",categories),100);assert.equal(expectedChildAllocation("major",categories),50);assert.equal(remainingChildAllocation("major",categories),0);assert.equal(firstOverallocatedCategoryGroup(categories),null);
 const result=calculateGradeBreakdown(categories),mid=result.items.find(x=>x.categoryId==="midterm"),fin=result.items.find(x=>x.categoryId==="final");
 assert.equal(mid.courseWeight,12);assert.equal(fin.courseWeight,18);assert.equal(mid.percent,86);assert.equal(fin.percent,86);assert.equal(mid.earnedCourse,10.32);assert.equal(fin.earnedCourse,15.48);assert.equal(result.rawTotalPercent,51.6);
 assert.deepEqual({raw:result.domains[0].rawEquivalentPercent,weighted:result.domains[0].parentWeightedScore},{raw:86,weighted:51.6});
});

test("deeper child allocations preserve their effective course contributions",()=>{
 const categories=[cat("course",null,100,[],70),cat("final-design","course",50,[],70),cat("design","final-design",20,[scored(80)]),cat("program-flow","final-design",30,[scored(70)]),cat("other-course-component","course",50,[scored(80)],70)];
 assert.equal(expectedChildAllocation(null,categories),100);assert.equal(expectedChildAllocation("course",categories),100);assert.equal(expectedChildAllocation("final-design",categories),50);assert.equal(remainingChildAllocation("final-design",categories),0);assert.equal(firstOverallocatedCategoryGroup(categories),null);
 const result=calculateGradeBreakdown(categories),design=result.items.find(x=>x.categoryId==="design"),flow=result.items.find(x=>x.categoryId==="program-flow");
 assert.equal(design.courseWeight,20);assert.equal(flow.courseWeight,30);assert.equal(design.percent,86);assert.equal(flow.percent,79);assert.equal(design.earnedCourse,17.2);assert.equal(flow.earnedCourse,23.7);
 assert.equal(result.domains[0].rawEquivalentPercent,83.9);assert.equal(result.domains[0].parentWeightedScore,83.9);assert.equal(result.rawTotalPercent,83.9);
 const byId=new Map(calculateCategoryHierarchySummaries(categories,result).map(x=>[x.categoryId,x]));assert.equal(byId.get("design").weightedEquivalent,34.4);assert.equal(byId.get("program-flow").weightedEquivalent,47.4);assert.equal(byId.get("final-design").weightedEquivalent,40.9);
});

test("three-level parent allocations recursively produce course-point contributions",()=>{
 const categories=[cat("lecture",null,60),cat("major","lecture",50),cat("prelim","major",10,[scored(100)]),cat("midterm","major",15,[scored(100)]),cat("finals","major",25,[scored(100)]),cat("self","lecture",25,[scored(100)]),cat("quiz","lecture",15,[scored(100)]),cat("attendance","lecture",10,[scored(null,1,"Attendance · 2026-11-01","PRESENT")])];
 assert.equal(expectedChildAllocation("lecture",categories),100);assert.equal(expectedChildAllocation("major",categories),50);assert.equal(remainingChildAllocation("major",categories),0);
 const result=calculateGradeBreakdown(categories);assert.equal(result.items.reduce((sum,x)=>sum+x.courseWeight,0),60);assert.equal(result.rawTotalPercent,60);assert.deepEqual(result.items.map(x=>x.courseWeight),[6,9,15,15,9,6]);
});

test("combined 60/40 template uses configured parent allocations at each nested level",()=>{
 const scaled=scaleGradingTemplateWeights(LECTURE_LAB_GRADING_TEMPLATE,{lecture:60,laboratory:40});
 assert.deepEqual(scaled.map(x=>x.weight),[60,50,10,15,25,25,15,10,40,50,50]);
 const weight=key=>scaled.find(x=>x.key===key).weight;
 assert.equal(weight("major-examinations")+weight("self-evaluation")+weight("quizzes-assignments")+weight("attendance-participation"),100);
 assert.equal(weight("prelim")+weight("midterm")+weight("finals"),50);
 assert.equal(weight("laboratory-exam")+weight("laboratory-exercise"),100);
});

test("pending subcategories retain their unearned share of the parent's configured allocation",()=>{
 const categories=[cat("course",null,100),cat("major","course",50),cat("quiz","course",50,[scored(90)]),cat("midterm","major",20,[scored(75)]),cat("final","major",30,[pending()])];
 const result=calculateGradeBreakdown(categories),byId=new Map(calculateCategoryHierarchySummaries(categories,result).map(x=>[x.categoryId,x]));
 assert.equal(byId.get("major").rawEquivalentPercent,30);assert.equal(byId.get("major").weightedEquivalent,15);assert.equal(byId.get("course").rawEquivalentPercent,60);
 assert.equal(result.items.find(x=>x.categoryId==="midterm").courseWeight,20);assert.equal(result.rawTotalPercent,60);
});

test("Lecture/Laboratory allocations preserve earned grades without runtime normalization",()=>{
 const categories=[cat("lecture",null,60,[],70),cat("major","lecture",50,[],70),cat("prelim","major",10,[scored(80)],70),cat("midterm","major",15,[scored(80)],70),cat("finals","major",25,[scored(80)],70),cat("self","lecture",25,[scored(80)],70),cat("quiz","lecture",15,[scored(80)],70),cat("attendance","lecture",10,[scored(80)],70),cat("laboratory",null,40,[],70),cat("lab-exam","laboratory",50,[scored(80)],70),cat("lab-work","laboratory",50,[scored(80)],70)];
 assert.equal(expectedChildAllocation("lecture",categories),100);assert.equal(expectedChildAllocation("major",categories),50);assert.equal(expectedChildAllocation("laboratory",categories),100);assert.equal(categoryAllocationError(categories),null);
 const result=calculateGradeBreakdown(categories);assert.equal(result.items.reduce((sum,x)=>sum+x.courseWeight,0),100);assert.equal(result.rawTotalPercent,86);assert.equal(result.totalPercent,86);
});

test("Record Scores equivalent uses relative weight within root while final uses course weight", () => {
  const categories = [
    cat("lecture", null, 60, [], 70),
    cat("major", "lecture", 50, [], 70),
    cat("midterm", "major", 20, [scored(27, 50)]),
    cat("final", "major", 30, [scored(0, 50)]),
    cat("reporter", "lecture", 25, [scored(90, 100)]),
    cat("quiz", "lecture", 15, [scored(30, 100)]),
    cat("attendance", "lecture", 10, [scored(null, 1, "Attendance · 2026-11-01", "PRESENT")])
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


test("primary domain summaries use full relative weights before course weighting",()=>{
 const categories=[cat("lecture",null,60),cat("lecture-assessment","lecture",100,[scored(71.39)]),cat("laboratory",null,40),cat("lab-assessment","laboratory",100,[scored(89.5)])];
 const result=calculateGradeBreakdown(categories),lecture=result.domains.find(x=>x.categoryId==="lecture"),lab=result.domains.find(x=>x.categoryId==="laboratory");
 assert.deepEqual({raw:lecture.rawEquivalentPercent,weighted:lecture.parentWeightedScore},{raw:71.39,weighted:42.83});assert.deepEqual({raw:lab.rawEquivalentPercent,weighted:lab.parentWeightedScore},{raw:89.5,weighted:35.8});
 assert.equal(result.totalPercent,78.6);assert.equal(Number((lecture.parentWeightedScore+lab.parentWeightedScore).toFixed(1)),result.totalPercent);
});

test("domain summary is null until its primary component has at least one recorded score",()=>{
 const result=calculateGradeBreakdown([cat("lecture",null,60),cat("lecture-assessment","lecture",100,[pending()]),cat("lab",null,40),cat("lab-assessment","lab",100,[scored(80)])]);
 assert.deepEqual(result.domains.find(x=>x.categoryId==="lecture"),{categoryId:"lecture",courseWeight:60,rawEquivalentPercent:null,parentWeightedScore:null,recordedItems:0,pendingItems:1});
 assert.equal(result.domains.find(x=>x.categoryId==="lab").parentWeightedScore,32);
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


test("course grade uses relative child inputs and applies ancestor weights once",()=>{
 const categories=[cat("lecture",null,60),cat("laboratory",null,40),cat("major","lecture",50),cat("quizzes","lecture",25,[scored(100)]),cat("activities","lecture",15,[scored(100)]),cat("attendance","lecture",10,[scored(100)]),cat("midterm","major",20,[scored(80)],70),cat("finals","major",30,[scored(60)],70),cat("lab-work","laboratory",100,[scored(100)])];
 assert.equal(categoryAllocationError(categories),null);
 const result=calculateGradeBreakdown(categories),weights=new Map(result.items.map(x=>[x.categoryId,x.courseWeight]));
 assert.equal(weights.get("midterm"),12);assert.equal(weights.get("finals"),18);assert.equal(weights.get("quizzes"),15);assert.equal(weights.get("activities"),9);assert.equal(weights.get("attendance"),6);assert.equal(weights.get("lab-work"),40);assert.equal(result.totalPercent,90.4);
 const sums=new Map(calculateCategoryHierarchySummaries(categories,result).map(x=>[x.categoryId,x]));
 assert.equal(sums.get("major").rawEquivalentPercent,68);assert.equal(sums.get("major").weightedEquivalent,34);assert.equal(sums.get("lecture").rawEquivalentPercent,84);assert.equal(sums.get("lecture").weightedEquivalent,50.4);
});

test("Final Design subcategories use relative weights totaling 100, not its course weight",()=>{
 const categories=[cat("final-design",null,50),cat("design","final-design",40,[scored(80)]),cat("program-flow","final-design",60,[scored(70)]),cat("prototype",null,25,[scored(90)]),cat("activities",null,15,[scored(90)]),cat("attendance",null,10,[scored(90)])];
 assert.equal(expectedChildAllocation("final-design",categories),100);assert.equal(remainingChildAllocation("final-design",categories),0);assert.equal(categoryAllocationError(categories),null);
 const result=calculateGradeBreakdown(categories);assert.deepEqual(result.items.filter(x=>["design","program-flow"].includes(x.categoryId)).map(x=>x.courseWeight),[20,30]);
});

test("intermediate category summaries roll up relative descendants exactly once",()=>{
 const categories=[{id:"lecture",parentId:null,weight:60},{id:"major",parentId:"lecture",weight:50},{id:"prelim",parentId:"major",weight:10},{id:"midterm",parentId:"major",weight:15},{id:"finals",parentId:"major",weight:25},{id:"activities",parentId:"lecture",weight:50}];
 const calculation=[cat("lecture",null,60),cat("major","lecture",50),cat("prelim","major",10,[scored(40,50,"Prelim")]),cat("midterm","major",15,[scored(30,50,"Midterm")]),cat("finals","major",25,[scored(45,50,"Finals")]),cat("activities","lecture",50,[scored(45,50,"Activities")])];
 const result=calculateGradeBreakdown(calculation),byId=new Map(calculateCategoryHierarchySummaries(categories,result).map(x=>[x.categoryId,x]));
 assert.equal(byId.get("major").rawEquivalentPercent,79);assert.equal(byId.get("major").weightedEquivalent,39.5);assert.equal(byId.get("lecture").rawEquivalentPercent,84.5);assert.equal(byId.get("lecture").weightedEquivalent,50.7);assert.equal(byId.get("prelim").rawEquivalentPercent,80);assert.equal(byId.get("prelim").weightedEquivalent,16);
});



test("student grade details can display effective course weights through nested category allocations",()=>{
 const categories=[
  {id:"lecture",parentId:null,weight:60},{id:"laboratory",parentId:null,weight:40},
  {id:"major",parentId:"lecture",weight:50},{id:"quizzes",parentId:"lecture",weight:25},
  {id:"activities",parentId:"lecture",weight:15},{id:"attendance",parentId:"lecture",weight:10},
  {id:"midterm",parentId:"major",weight:20},{id:"finals",parentId:"major",weight:30},
  {id:"oral",parentId:"midterm",weight:6},{id:"written",parentId:"midterm",weight:14},
  {id:"lab-work",parentId:"laboratory",weight:100}
 ];
 const weights=calculateEffectiveCategoryCourseWeights(categories);
 assert.equal(weights.get("oral"),3.6);assert.equal(weights.get("written"),8.4);
 assert.equal(weights.get("finals"),18);assert.equal(weights.get("quizzes"),15);
 assert.equal(weights.get("activities"),9);assert.equal(weights.get("attendance"),6);assert.equal(weights.get("lab-work"),40);
});


test("official grade submission waits for all non-practice assignment and quiz work to be reviewed", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"),
    "utf8"
  );
  const start = route.indexOf('if ("submitGrades" in input)');
  const end = route.indexOf('if ("verifyGrades" in input)', start);
  assert.ok(start >= 0 && end > start);
  const submit = route.slice(start, end);
  const transactionStart = submit.indexOf("const submitted = await prisma.$transaction");
  const transactionEnd = submit.indexOf("if (!submitted.ok)", transactionStart);
  assert.ok(transactionStart >= 0 && transactionEnd > transactionStart);
  const transaction = submit.slice(transactionStart, transactionEnd);

  const subjectLock = transaction.indexOf("lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)");
  const lockHelper = route.slice(0, route.indexOf("async function ownedSubject("));
  assert.match(lockHelper, /FOR UPDATE/);
  const assignmentCount = transaction.indexOf("tx.activitySubmission.count");
  const legacyQuizCount = transaction.indexOf("tx.quizAttempt.count");
  const lmsQuizCount = transaction.indexOf("tx.lmsQuizAttempt.count");
  const pendingGuard = transaction.indexOf("if (pendingReviewCount)");
  const gradeSubmit = transaction.indexOf("tx.subject.updateMany");

  assert.ok(subjectLock >= 0);
  for (const position of [assignmentCount, legacyQuizCount, lmsQuizCount, pendingGuard, gradeSubmit]) {
    assert.ok(position > subjectLock);
  }
  assert.ok(assignmentCount < pendingGuard && legacyQuizCount < pendingGuard && lmsQuizCount < pendingGuard);
  assert.ok(pendingGuard < gradeSubmit);

  assert.match(transaction, /gradedAt: null,[\s\S]*?offline: false,[\s\S]*?activity: \{ subjectId, kind: "ASSIGNMENT", practice: false \}/);
  assert.match(transaction, /submittedAt: \{ not: null \},[\s\S]*?gradedAt: null,[\s\S]*?activity: \{ subjectId, kind: "QUIZ", practice: false \}/);
  assert.match(transaction, /status: "NEEDS_MANUAL_GRADING",[\s\S]*?quiz: \{ activity: \{ practice: false, module: \{ classId: subjectId \} \} \}/);
  assert.match(submit, /pendingReviewCount: submitted\.pendingReviewCount/);
  assert.match(submit, /Complete grading before submitting the class grade record/);
});


test("legacy quiz final submission is serialized with teacher close and official grade finalization", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/student/activities/route.ts"),
    "utf8"
  );
  const start = route.indexOf('if (input.action === "submit-quiz")');
  const end = route.indexOf('if ("failure" in submitted)', start);
  assert.ok(start >= 0 && end > start);
  const submit = route.slice(start, end);
  const transactionStart = submit.indexOf("const submitted = await prisma.$transaction");
  assert.ok(transactionStart >= 0);
  const transaction = submit.slice(transactionStart);

  const subjectLock = transaction.indexOf('FOR UPDATE');
  const activityRead = transaction.indexOf("tx.classActivity.findFirst");
  const enrollmentRead = transaction.indexOf("tx.enrollment.findFirst");
  const attemptRead = transaction.indexOf("tx.quizAttempt.findFirst");
  const attemptWrite = transaction.indexOf("tx.quizAttempt.update");
  const scoreWrite = transaction.indexOf("tx.score.upsert");

  assert.ok(subjectLock >= 0);
  for (const position of [activityRead, enrollmentRead, attemptRead, attemptWrite]) {
    assert.ok(position > subjectLock);
  }
  assert.ok(activityRead < attemptWrite && enrollmentRead < attemptWrite && attemptRead < attemptWrite);
  assert.ok(scoreWrite > attemptWrite);
  assert.match(transaction, /status: "OPEN"/);
  assert.match(transaction, /currentActivity\.availableAt/);
  assert.match(transaction, /currentActivity\.dueAt/);
  assert.match(transaction, /!currentActivity\.practice && locked\[0\]\.gradeStatus !== "DRAFT"/);
  assert.match(transaction, /OR: activityEnrollmentIdentity\(student\)/);
  assert.match(transaction, /submittedAt: transactionNow/);
  assert.match(transaction, /gradedAt: grade\.manualGradingRequired \? null : transactionNow/);
});


test("class analytics normalizes legacy class remarks and reconciles grade distribution counts", () => {
  const rows = [
    { id: "pass-95", finalPercent: 95, remarks: null },
    { id: "pass-75", finalPercent: 75, remarks: "PASS" },
    { id: "risk-60", finalPercent: 60, remarks: "FAILED" },
    { id: "fail-59", finalPercent: 59, remarks: null },
    { id: "inc-code", finalPercent: 100, remarks: "INC" },
    { id: "inc-legacy", finalPercent: 98, remarks: "INCOMPLETE" },
    { id: "np-legacy", finalPercent: 90, remarks: "NO EXAMINATION PERMIT" },
    { id: "np-code", finalPercent: 88, remarks: "NP" },
    { id: "drop-code", finalPercent: 86, remarks: "DROPPED" },
    { id: "drop-drp", finalPercent: 84, remarks: "DRP" },
    { id: "drop-word", finalPercent: 82, remarks: "DROP" },
    { id: "pending", finalPercent: null, remarks: null },
    { id: "invalid", finalPercent: Number.NaN, remarks: null }
  ];

  const summary = buildClassAnalyticsSummary(rows, 2);
  assert.deepEqual(summary.graded.map(row => row.id), ["pass-95", "pass-75", "risk-60", "fail-59"]);
  assert.equal(summary.average, 72.25);
  assert.equal(summary.passing, 2);
  assert.equal(summary.atRisk, 1);
  assert.equal(summary.failing, 1);
  assert.equal(summary.attendanceDanger, 2);
  assert.equal(summary.leader?.id, "pass-95");
  assert.deepEqual(summary.bands, [
    { label: "90–100%", count: 1 },
    { label: "75–89%", count: 1 },
    { label: "60–74%", count: 1 },
    { label: "Below 60%", count: 1 }
  ]);
  assert.equal(summary.bands.reduce((total, band) => total + band.count, 0), summary.graded.length);
  assert.equal(summary.passing + summary.atRisk + summary.failing, summary.graded.length);
});

test("class analytics returns stable empty metrics when the roster has no numeric grades", () => {
  const summary = buildClassAnalyticsSummary([
    { finalPercent: null, remarks: null },
    { finalPercent: 100, remarks: "INCOMPLETE" },
    { finalPercent: 90, remarks: "DRP" },
    { finalPercent: 80, remarks: "NP" }
  ]);
  assert.deepEqual(summary.graded, []);
  assert.equal(summary.average, null);
  assert.equal(summary.passing, 0);
  assert.equal(summary.atRisk, 0);
  assert.equal(summary.failing, 0);
  assert.equal(summary.attendanceDanger, 0);
  assert.equal(summary.leader, null);
  assert.deepEqual(summary.bands.map(band => band.count), [0, 0, 0, 0]);
});

test("attendance alert labels and analytics use the same exact 20 percent high-risk boundary", () => {
  assert.equal(attendanceAlertLevel(null), "none");
  assert.equal(attendanceAlertLevel(9.99), "none");
  assert.equal(attendanceAlertLevel(10), "early");
  assert.equal(attendanceAlertLevel(19.99), "early");
  assert.equal(attendanceAlertLevel(20), "critical");
  assert.equal(attendanceAlertLevel(20.01), "critical");
});


test("teacher Class Analytics uses the shared grade summary and attendance risk classifier", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  assert.match(portal, /buildClassAnalyticsSummary\(\s*detail\?\.enrollments\s*\?\?\s*\[\]/);
  assert.match(portal, /const alertLevel = attendanceAlertLevel\(absencePercent\)/);
  assert.match(portal, /atRisk: alertLevel === "critical"/);
  assert.match(portal, /20% or more absent days/);
  assert.doesNotMatch(portal, /!\["INC", "NP", "DROPPED"\]\.includes\(enrollment\.remarks/);
});

test("submitted grade corrections require confirmation and return the class to Registrar review", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"),
    "utf8"
  );
  assert.match(route, /confirmRegistrarResubmission: z\.literal\(true\)/);

  const start = route.indexOf('if ("gradeChange" in input)');
  const end = route.indexOf('if ("recallGrades" in input)', start);
  assert.ok(start >= 0 && end > start);
  const handler = route.slice(start, end);

  assert.match(handler, /subject\.gradeStatus !== "SUBMITTED" && subject\.gradeStatus !== "VERIFIED"/);
  const lock = handler.indexOf('FOR UPDATE');
  const latestStatus = handler.indexOf("tx.subject.findFirst");
  const enrollmentRead = handler.indexOf("tx.enrollment.findFirst");
  const enrollmentWrite = handler.indexOf("tx.enrollment.updateMany");
  const subjectWrite = handler.indexOf("tx.subject.update(");
  const historyWrite = handler.indexOf("tx.gradeChangeHistory.create");
  const auditWrite = handler.indexOf("tx.auditEvent.create");

  assert.ok(lock >= 0);
  for (const position of [latestStatus, enrollmentRead, enrollmentWrite, subjectWrite, historyWrite, auditWrite]) {
    assert.ok(position > lock);
  }
  assert.ok(latestStatus < enrollmentRead && enrollmentRead < enrollmentWrite);
  assert.ok(enrollmentWrite < subjectWrite && subjectWrite < historyWrite && historyWrite < auditWrite);
  assert.match(handler, /currentEnrollment\.finalGradeOverride/);
  assert.match(handler, /currentEnrollment\.scores\.filter/);
  assert.doesNotMatch(handler, /const previousFinalGrade = enrollment\.finalGradeOverride/);
  assert.match(handler, /const nextSubmittedAt = new Date\(Math\.max\([\s\S]*Date\.now\(\)[\s\S]*currentSubject\.submittedAt\?\.getTime\(\)[\s\S]*\+ 1/);
  assert.match(handler, /data: \{ gradeStatus: "SUBMITTED", submittedAt: nextSubmittedAt, verifiedAt: null \}/);
  assert.match(handler, /submittedAt: saved\.submittedAt/);
  assert.match(handler, /registrarResubmissionRequired: true/);
  assert.match(handler, /returned the class record to Registrar review/);
});

test("teacher grade correction prompts for Registrar resubmission before saving", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const start = portal.indexOf("async function saveGradeChange(");
  const end = portal.indexOf("async function submitGrades()", start);
  assert.ok(start >= 0 && end > start);
  const handler = portal.slice(start, end);

  const confirmation = handler.indexOf("if (!window.confirm(confirmMessage)) return;");
  const mutation = handler.indexOf("await api(");
  assert.ok(confirmation >= 0 && mutation > confirmation, "confirmation must precede the API mutation");
  assert.match(handler, /window\.confirm\(confirmMessage\)/);
  assert.match(handler, /confirmRegistrarResubmission: true/);
  assert.match(handler, /await loadDetail\(\);[\s\S]*await loadSubjects\(\)/);
  assert.match(handler, /corrected grade sheet through the school's official records/);
  assert.match(portal, /\(detail\.gradeStatus === "SUBMITTED" \|\| detail\.gradeStatus === "VERIFIED"\) && !suppressNumericGrade/);
  assert.match(portal, /Save correction and request resubmission/);
});

test("Registrar verification serializes with grade corrections and rejects a stale submission timestamp", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"),
    "utf8"
  );
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");

  assert.match(route, /verifyGradesSchema = z\.object\([\s\S]*expectedSubmittedAt: z\.union\(\[z\.iso\.datetime\(\{ offset: true \}\), z\.null\(\)\]\)/);
  const start = route.indexOf('if ("verifyGrades" in input)');
  const end = route.indexOf('if (subject.gradeStatus !== "DRAFT") return NextResponse.json({ error: "This class record is locked after grade submission.', start);
  assert.ok(start >= 0 && end > start);
  const handler = route.slice(start, end);

  const lock = handler.indexOf("FOR UPDATE");
  const latestSubjectRead = handler.indexOf("tx.subject.findFirst");
  const staleTimestampGuard = handler.indexOf("expectedSubmittedAt?.getTime()");
  const verifyWrite = handler.indexOf("tx.subject.updateMany");
  const auditWrite = handler.indexOf("tx.auditEvent.create");
  const outboxWrite = handler.indexOf("tx.gradeVerificationEmailDelivery.createMany");

  assert.ok(lock >= 0);
  for (const position of [latestSubjectRead, staleTimestampGuard, verifyWrite, auditWrite, outboxWrite]) {
    assert.ok(position > lock);
  }
  assert.ok(latestSubjectRead < staleTimestampGuard);
  assert.ok(staleTimestampGuard < verifyWrite && verifyWrite < auditWrite && auditWrite < outboxWrite);
  assert.match(handler, /submittedAt: currentSubject\.submittedAt/);
  assert.match(handler, /This grade sheet was amended after the verification prompt opened/);

  const startUi = portal.indexOf("async function verifyGrades()");
  const endUi = portal.indexOf("async function recallSubmittedGrades()", startUi);
  assert.ok(startUi >= 0 && endUi > startUi);
  const uiHandler = portal.slice(startUi, endUi);
  assert.match(uiHandler, /expectedSubmittedAt: detail\.submittedAt/);
});

test("submitted and verified grade records are immutable outside the audited correction and visibility flows", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"),
    "utf8"
  );
  const bulk = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/bulk-scores/route.ts"),
    "utf8"
  );
  const attendance = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/attendance/route.ts"),
    "utf8"
  );
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");

  const correctionStart = route.indexOf('if ("gradeChange" in input)');
  const recallStart = route.indexOf('if ("recallGrades" in input)', correctionStart);
  const submitStart = route.indexOf('if ("submitGrades" in input)');
  const verifyStart = route.indexOf('if ("verifyGrades" in input)');
  const ordinaryPatchGuard = route.indexOf('if (subject.gradeStatus !== "DRAFT") return NextResponse.json({ error: "This class record is locked after grade submission.');
  assert.ok(correctionStart >= 0 && recallStart > correctionStart);
  assert.ok(submitStart > recallStart && verifyStart > submitStart);
  assert.ok(ordinaryPatchGuard > verifyStart, "ordinary score/remark/assessment PATCH actions must be guarded after explicit correction, recall, and verification actions");
  assert.match(route.slice(submitStart, verifyStart), /if \(subject\.gradeStatus !== "DRAFT"\)/);

  const postStart = route.indexOf("export async function POST(");
  const postGuard = route.indexOf('if (subject.gradeStatus !== "DRAFT")', postStart);
  assert.ok(postStart >= 0 && postGuard > postStart, "roster, assessment and category creation must require Draft");
  const postHandlers = route.slice(postStart);
  assert.match(postHandlers, /lockDraftSubject\(tx, subjectId, teacher\.id, teacher\.schoolId\)/);
  assert.match(postHandlers, /The class was submitted before the roster import could be saved/);
  assert.match(postHandlers, /The class was submitted before the assessment could be created/);

  const bulkStart = bulk.indexOf("export async function POST(");
  const bulkLock = bulk.indexOf("FOR UPDATE", bulkStart);
  const bulkStatusRead = bulk.indexOf("tx.subject.findFirst", bulkLock);
  const bulkWrite = bulk.indexOf('INSERT INTO "Score"', bulkLock);
  assert.ok(bulkStart >= 0 && bulkLock > bulkStart && bulkStatusRead > bulkLock && bulkWrite > bulkStatusRead);
  assert.match(bulk, /currentSubject\.gradeStatus !== "DRAFT"/);

  const attendancePostStart = attendance.indexOf("export async function POST(");
  const attendancePutStart = attendance.indexOf("export async function PUT(");
  const attendancePost = attendance.slice(attendancePostStart, attendancePutStart);
  const attendancePut = attendance.slice(attendancePutStart);
  assert.match(attendancePost, /subject\.gradeStatus !== "DRAFT"/);
  assert.match(attendancePut, /subject\.gradeStatus !== "DRAFT"/);
  for (const handler of [attendancePost, attendancePut]) {
    const lock = handler.indexOf("FOR UPDATE");
    const latestStatus = handler.indexOf("tx.subject.findFirst", lock);
    const write = Math.max(handler.indexOf("tx.assessment.create", lock), handler.indexOf('INSERT INTO "Score"', lock));
    assert.ok(lock >= 0 && latestStatus > lock && write > latestStatus);
    assert.match(handler, /currentSubject\.gradeStatus !== "DRAFT"/);
  }

  const saveScoreStart = portal.indexOf("function saveScore(");
  const saveScoreEnd = portal.indexOf("async function loadGradeEmailRecipients(", saveScoreStart);
  const scoreFunctions = portal.slice(saveScoreStart, saveScoreEnd);
  assert.match(scoreFunctions, /if \(!detail \|\| detail\.gradeStatus !== "DRAFT"\) return/);
  assert.match(portal, /async function saveRemark\(enrollmentId: string, remark: string\) \{\s*if \(!detail \|\| detail\.gradeStatus !== "DRAFT"\) return/);
  assert.match(portal, /disabled=\{detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.match(portal, /disabled=\{busy\|\|detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.match(portal, /Read-only until recalled to Draft/);
  assert.match(portal, /gradeStatus === "SUBMITTED" \|\| detail\.gradeStatus === "VERIFIED"/);
});

test("open class editor, roster and attendance dialogs remain read-only after submission", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const calendar = fs.readFileSync(path.join(__dirname, "../src/components/PhilippineHolidayCalendar.tsx"), "utf8");

  const editStart = portal.indexOf("{editOpen && detail");
  const editEnd = portal.indexOf("{createOpen &&", editStart);
  assert.ok(editStart >= 0 && editEnd > editStart);
  const editModal = portal.slice(editStart, editEnd);
  assert.match(editModal, /editDetails\.classId[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.match(editModal, /editDetails\.code[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.match(editModal, /editDetails\.title[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.match(editModal, /row\.label[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.ok(editModal.includes('<TimeDropdown label="Starts" value={row.startTime} disabled={busy||detail.gradeStatus!=="DRAFT"}'));
  assert.ok(editModal.includes('disabled={busy||detail.gradeStatus!=="DRAFT"}>Save class details'));

  const attendanceStart = portal.indexOf("{attendanceOpen && detail");
  const attendanceEnd = portal.indexOf("{editOpen && detail", attendanceStart);
  assert.ok(attendanceStart >= 0 && attendanceEnd > attendanceStart);
  const attendanceModal = portal.slice(attendanceStart, attendanceEnd);
  assert.match(attendanceModal, /attendanceDate[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.match(attendanceModal, /attendanceType[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.match(attendanceModal, /PhilippineHolidayCalendar selectedDate=\{attendanceDate\}[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!==\"DRAFT\"\}/);
  assert.ok(attendanceModal.includes('disabled={busy||detail.gradeStatus!=="DRAFT"}>Add attendance day'));

  const rosterStart = portal.indexOf("{rosterOpen &&");
  const rosterEnd = portal.indexOf("{((teacher &&", rosterStart);
  assert.ok(rosterStart >= 0 && rosterEnd > rosterStart);
  const rosterModal = portal.slice(rosterStart, rosterEnd);
  assert.match(rosterModal, /rosterText[\s\S]*disabled=\{busy\|\|detail\?\.gradeStatus!==\"DRAFT\"\}/);
  assert.ok(rosterModal.includes('disabled={busy||detail?.gradeStatus!=="DRAFT"}>Add roster records'));

  const assessmentStart = portal.indexOf("{assessmentOpen && detail");
  const assessmentEnd = portal.indexOf("<OnboardingGuide", assessmentStart);
  assert.ok(assessmentStart >= 0 && assessmentEnd > assessmentStart);
  const assessmentModal = portal.slice(assessmentStart, assessmentEnd);
  assert.match(assessmentModal, /name="title"[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!=="DRAFT"\}/);
  assert.match(assessmentModal, /name="categoryId"[\s\S]*disabled=\{busy\|\|detail\.gradeStatus!=="DRAFT"\}/);
  assert.ok(assessmentModal.includes('disabled={busy||detail.gradeStatus!=="DRAFT"}>Add assessment'));
  assert.ok(portal.includes('<input id="bulk-score-file" className="form-control" type="file" accept=".csv,text/csv" disabled={busy||detail.gradeStatus!=="DRAFT"}'));

  const timeStart = portal.indexOf("function TimeDropdown(");
  const timeEnd = portal.indexOf("function parseCsv(", timeStart);
  const timeDropdown = portal.slice(timeStart, timeEnd);
  assert.match(timeDropdown, /disabled\?: boolean/);
  assert.ok(timeDropdown.includes("disabled={disabled}"));
  assert.match(calendar, /disabled = false/);
  assert.match(calendar, /ph-calendar-day[\s\S]*disabled=\{disabled\}/);
  assert.match(calendar, /Previous month[\s\S]*disabled=\{disabled\}/);
  assert.match(calendar, /Next month[\s\S]*disabled=\{disabled\}/);
});

test("class editor handlers refuse stale non-draft writes before calling the API", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const cases = [
    ["async function saveSubjectDetails(", "async function deleteSubject()"],
    ["async function addRoster(", "async function addAssessment("],
    ["async function addAssessment(", "async function addAttendanceSession("],
    ["async function createAttendanceDay(", "async function saveWeights()"],
    ["async function saveRosterStudent(", "async function deleteRosterStudent("]
  ];
  for (const [name, endName] of cases) {
    const start = portal.indexOf(name);
    const end = portal.indexOf(endName, start);
    assert.ok(start >= 0 && end > start, "missing handler boundaries for " + name);
    const handler = portal.slice(start, end);
    assert.match(handler, /detail\.gradeStatus !== "DRAFT"/, name + " must guard the Draft state");
  }
});


test("roster deletion restores Google Chat membership when the locked database deletion does not commit", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"),
    "utf8"
  );
  const start = route.indexOf('if ("deleteEnrollmentId" in input)');
  const end = route.indexOf('if ("copyGradingFromSubjectId" in input)', start);
  assert.ok(start >= 0 && end > start);
  const handler = route.slice(start, end);

  assert.match(handler, /let chatRemovalEnrollmentId: string \| null = null/);
  assert.match(handler, /const restoreGoogleChatMembership = async \(\) =>/);
  assert.match(handler, /syncGoogleChatEnrollment\(chatRemovalEnrollmentId, teacher.schoolId\)/);
  assert.match(handler, /catch \(cause\) \{\s*await restoreGoogleChatMembership\(\);\s*throw cause;/);
  assert.match(handler, /if \(!deleted\.ok\) \{\s*await restoreGoogleChatMembership\(\);/);
  assert.match(handler, /if \(!restored\.synced && restored\.reason !== "not-configured"\)/);
});


test("roster deletion serializes Google Chat removal with the Draft check and defers Drive cleanup until commit", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"),
    "utf8"
  );
  const start = route.indexOf('if ("deleteEnrollmentId" in input)');
  const end = route.indexOf('if ("copyGradingFromSubjectId" in input)', start);
  assert.ok(start >= 0 && end > start);
  const handler = route.slice(start, end);

  const transactionStart = handler.indexOf("deleted = await prisma.$transaction");
  const lock = handler.indexOf("lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)", transactionStart);
  const enrollmentRead = handler.indexOf("tx.enrollment.findFirst", lock);
  const chatRemoval = handler.indexOf("removeGoogleChatEnrollment(currentEnrollment.id, teacher.schoolId)", lock);
  const enrollmentDelete = handler.indexOf("tx.enrollment.deleteMany", lock);
  const auditWrite = handler.indexOf("tx.auditEvent.create", enrollmentDelete);
  const transactionEnd = handler.indexOf("}, { timeout: 20000 });", enrollmentDelete);
  const driveCleanup = handler.indexOf("reconcileGoogleDrivePermissionEntitlements", transactionEnd);

  assert.ok(transactionStart >= 0);
  assert.ok(lock > transactionStart);
  assert.match(handler, /\}, \{ timeout: 20000 \}\);/);
  assert.ok(enrollmentRead > lock);
  assert.ok(chatRemoval > enrollmentRead && chatRemoval < enrollmentDelete);
  assert.ok(enrollmentDelete < auditWrite && auditWrite < transactionEnd);
  assert.ok(driveCleanup > transactionEnd, "Drive access cleanup must not run when the Draft lock rejects deletion");
  assert.match(handler.slice(transactionEnd), /if \(!deleted\.ok\)[\s\S]*?const cleanup = await reconcileGoogleDrivePermissionEntitlements/);
  assert.match(handler, /The class was submitted before this roster change could finish/);
});

test("draft class deletion does not reconcile Drive until the locked database delete commits and restores removed Chat members on failure", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"),
    "utf8"
  );
  const start = route.indexOf('if ("deleteSubject" in input)');
  const end = route.indexOf('if ("submitGrades" in input)', start);
  assert.ok(start >= 0 && end > start);
  const handler = route.slice(start, end);

  const chatRemoval = handler.indexOf("removeGoogleChatSubjectMembers(subjectId, teacher.schoolId)");
  const transactionStart = handler.indexOf("deleted = await prisma.$transaction");
  const lock = handler.indexOf("lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)", transactionStart);
  const ledgerRead = handler.indexOf("tx.googleDriveFilePermission.findMany", transactionStart);
  const subjectDelete = handler.indexOf("tx.subject.deleteMany", transactionStart);
  const transactionReturn = handler.indexOf("return { permissionRecordIds:", subjectDelete);
  const transactionEnd = handler.indexOf("});", transactionReturn);
  const driveCleanup = handler.indexOf("reconcileGoogleDrivePermissionEntitlements", transactionEnd);

  assert.ok(chatRemoval > 0 && chatRemoval < transactionStart);
  assert.ok(transactionStart > chatRemoval);
  assert.ok(lock > transactionStart);
  assert.ok(ledgerRead > lock && ledgerRead < subjectDelete);
  assert.ok(subjectDelete > ledgerRead && transactionReturn > subjectDelete);
  assert.ok(transactionEnd > transactionReturn);
  assert.ok(driveCleanup > transactionEnd, "Drive cleanup must run only after the class delete commits");
  assert.match(handler, /permissionRecordIds: permissionRecords\.map\(record => record\.id\)/);
  assert.match(handler, /permissionRecordIds\s*\n\s*\}/);
  assert.match(handler, /permissionBatchSize = 100/);
  assert.match(handler, /restoreRemovedGoogleChatMemberships/);
  assert.match(handler, /removedEnrollmentIds: string\[\]/);
  assert.match(handler, /syncGoogleChatEnrollment\(enrollmentId, teacher\.schoolId\)/);
  assert.match(handler, /restoreRemovedGoogleChatMemberships\(chatCleanup\.removedEnrollmentIds\)/);
  assert.match(handler, /if \(!chatCleanup\.ok\) \{[\s\S]*?restoreRemovedGoogleChatMemberships\(chatCleanup\.removedEnrollmentIds\)/);
  assert.match(handler, /catch \(cause\) \{[\s\S]*?restoreRemovedGoogleChatMemberships\(chatCleanup\.removedEnrollmentIds\)[\s\S]*?throw cause;/);
  assert.match(handler, /if \(!deleted\) \{[\s\S]*?restoreRemovedGoogleChatMemberships\(chatCleanup\.removedEnrollmentIds\)/);
});


test("whole-class Google Drive cleanup keeps ledger rows after the Subject is deleted", () => {
  const schema = fs.readFileSync(path.join(__dirname, "../prisma/schema.prisma"), "utf8");
  const migration = fs.readFileSync(
    path.join(__dirname, "../prisma/migrations/20261218140000_preserve_drive_permission_ledger_on_class_delete/migration.sql"),
    "utf8"
  );
  const lifecycle = fs.readFileSync(path.join(__dirname, "../src/lib/google-drive-permission-lifecycle.ts"), "utf8");

  const modelStart = schema.indexOf("model GoogleDriveFilePermission");
  const modelEnd = schema.indexOf("\nmodel ", modelStart + 8);
  const model = schema.slice(modelStart, modelEnd);
  assert.match(model, /subjectId\s+String\?/);
  assert.match(model, /subject\s+Subject\?\s+@relation\(fields: \[subjectId\], references: \[id\], onDelete: SetNull\)/);
  assert.match(migration, /DROP CONSTRAINT "GoogleDriveFilePermission_subjectId_fkey"/);
  assert.match(migration, /ALTER COLUMN "subjectId" DROP NOT NULL/);
  assert.match(migration, /FOREIGN KEY \("subjectId"\) REFERENCES "Subject"\("id"\)[\s\S]*?ON DELETE SET NULL ON UPDATE CASCADE/);
  assert.match(lifecycle, /permissionRecordIds\?: string\[\]/);
  assert.match(lifecycle, /at most 100 exact ledger IDs per batch/);
  assert.match(lifecycle, /input\.permissionRecordIds \? \["PENDING", "ACTIVE", "FAILED"\] : \["ACTIVE", "FAILED"\]/);
  assert.match(lifecycle, /id: \{ in: \[\.\.\.new Set\(exactRecordIds\)\] \}/);
  assert.match(lifecycle, /status: \{ in: \["PENDING", "ACTIVE", "FAILED"\] \}/);
});

