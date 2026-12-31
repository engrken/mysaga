const assert = require("node:assert/strict");
const test = require("node:test");
const ts = require("typescript");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const raw = fs.readFileSync(path.join(__dirname, "../src/lib/scorebook-layout.ts"),"utf8");
const compiled=ts.transpileModule(raw,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const m={exports:{}};new Function("exports","module",compiled)(m.exports,m);
const {buildWorkbookPages, workbookColumnBudget, estimateWorkbookSegmentWidth, workbookWidths}=m.exports;
const source=[
{id:"self",label:"Self-Evaluation",assessmentIds:["s1","s2","s3"]},
{id:"quizzes",label:"Quizzes",assessmentIds:["q1","q2","q3"]},
{id:"mid",label:"Midterm",assessmentIds:["m1"]},
{id:"final",label:"Final",assessmentIds:["f1"]},
{id:"lab",label:"Lab",assessmentIds:["l1","l2","l3","l4"]}
];
test("Auto-fit contains every assessment exactly once and preserves original order",()=>{
  for(const width of [760,900,1100,1440,1920,2560]){
    const pages=buildWorkbookPages(source,width);
    const actual=pages.flatMap(p=>p.segments.flatMap(s=>s.assessmentIds));
    assert.deepEqual(actual,source.flatMap(s=>s.assessmentIds));
    assert.equal(new Set(actual).size,actual.length);
  }
});
test("narrower workspaces show fewer assessment columns per page",()=>{
  assert.ok(buildWorkbookPages(source,900).length > buildWorkbookPages(source,2000).length);
});
test("each page fits the measured column budget at desktop widths",()=>{
  for (const width of [900,1100,1280,1600,1920]) {
    for (const page of buildWorkbookPages(source,width)) {
      const pixels=page.segments.reduce((sum,segment)=>sum+estimateWorkbookSegmentWidth(segment.assessmentIds.length,width),0);
      assert.ok(pixels<=workbookColumnBudget(width), `width ${width} exceeded by ${pixels-workbookColumnBudget(width)}`);
    }
  }
});
test("long individual category splits without hiding assessments or totals",()=>{
 const pages=buildWorkbookPages([{id:"ex",label:"Exercises",assessmentIds:Array.from({length:24},(_,i)=>String(i))}],980);
 assert.ok(pages.length>1);
 assert.equal(pages.flatMap(p=>p.segments.flatMap(s=>s.assessmentIds)).length,24);
 assert.ok(pages.every(p=>p.segments[0].totalParts===pages.length));
});
test("no category items does not create phantom pages",()=>{
 assert.deepEqual(buildWorkbookPages([],1200),[]);
 assert.deepEqual(buildWorkbookPages([{id:"a",label:"No items",assessmentIds:[]}],1200),[]);
});
test("each assessment group reserves Total Raw and Equivalent subtotal columns",()=>{
 const widths=workbookWidths(1200);
 assert.equal(estimateWorkbookSegmentWidth(3,1200),3*widths.assessment+2*widths.equivalent);
 assert.equal(estimateWorkbookSegmentWidth(3,1200,2),3*widths.assessment+6*widths.equivalent);
 assert.equal(Object.hasOwn(widths,"weight"),false);
});
test("student name and summary column widths remain useful",()=>{
 const w=workbookWidths(1500);
 assert.ok(w.student>=200);
 assert.ok(w.total>=100);
 assert.ok(w.final>=85);
 assert.ok(w.assessment>=75);
});


test("Show all layout keeps a floating horizontal scrollbar synchronized with the workbook",()=>{
 const portal=fs.readFileSync(path.join(__dirname,"../src/components/Portal.tsx"),"utf8");
 const css=fs.readFileSync(path.join(__dirname,"../src/app/globals.css"),"utf8");
 assert.ok(portal.includes('id="score-sheet-scroll-viewport"'));
 assert.ok(portal.includes("ref={scorebookScrollRef}"));
 assert.ok(portal.includes("ref={scorebookFloatingScrollRef}"));
 assert.ok(portal.includes('scorebookFloatingScroll.visible && scorebookView === "all"'));
 assert.ok(portal.includes('import { createPortal } from "react-dom"'));
 assert.match(portal,/scorebookFloatingScroll\.visible && scorebookView === "all" && typeof document !== "undefined" && createPortal\(/);
 assert.ok(portal.includes("document.body)"));
 assert.ok(portal.includes("[scorebookFloatingScroll.visible, scorebookFloatingScroll.left, scorebookFloatingScroll.width, scorebookFloatingScroll.scrollWidth, scorebookView]"));
 assert.ok(portal.includes("function syncHorizontalScrollProgress(source: HTMLElement, target: HTMLElement)"));
 assert.ok(portal.includes("const sourceRange = Math.max(0, source.scrollWidth - source.clientWidth)"));
 assert.ok(portal.includes("const targetRange = Math.max(0, target.scrollWidth - target.clientWidth)"));
 assert.ok(portal.includes("source.scrollLeft / sourceRange"));
 assert.ok(portal.includes("progress * targetRange"));
 assert.ok(portal.includes("syncHorizontalScrollProgress(event.currentTarget, floating)"));
 assert.ok(portal.includes("syncHorizontalScrollProgress(event.currentTarget, sheet)"));
 assert.ok(portal.includes("useLayoutEffect"));
 assert.match(portal,/track\.style\.width = `\$\{floating\.clientWidth \+ workbookRange\}px`/);
 assert.ok(portal.includes("sheet.getBoundingClientRect()"));
 assert.ok(portal.includes("new ResizeObserver(updateFloatingScrollbar)"));
 assert.match(css,/\.score-sheet-floating-scroll\s*\{[^}]*position:\s*fixed/s);
 assert.match(css,/\.score-sheet-floating-scroll-track\s*\{[^}]*flex:\s*none/s);
 assert.match(css,/\.score-sheet-floating-scroll\s*\{[^}]*box-sizing:\s*border-box/s);
 assert.match(css,/scrollbar-color:\s*#c3c9d1\s+#eef1f4/);
 assert.match(css,/\.score-sheet-floating-scroll\[data-bs-theme="dark"\]/);
 assert.doesNotMatch(css,/\.portal-layout\s+\.score-sheet-floating-scroll/);
 assert.match(css,/@media\s*\(max-width:\s*760px\),\s*print\s*\{[^}]*\.score-sheet-floating-scroll/s);
});


test("Record Scores Excel export preserves detailed assessment and component columns", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const exportStart = portal.indexOf("function downloadGradeSheetXlsx(");
  const exportEnd = portal.indexOf("async function downloadFcuGradeXlsx", exportStart);
  const exporter = portal.slice(exportStart, exportEnd);
  assert.ok(exportStart >= 0 && exportEnd > exportStart);
  assert.match(exporter, /type ScoreColumn = .*kind: "assessment"/);
  assert.match(exporter, /kind: "total-raw"/);
  assert.match(exporter, /kind: "equivalent"/);
  assert.match(exporter, /calculateCategoryHierarchySummaries/);
  assert.match(exporter, /orientation="landscape"/, "the existing Record Scores workbook orientation remains landscape");
  assert.match(exporter, /fitToWidth="1"/, "the existing page fitting behavior is retained");
  assert.match(exporter, /const academicAssessments =/);
  assert.match(exporter, /const assessmentTitle =/);
  assert.match(exporter, /for \(const item of node\.items\)/);
  assert.doesNotMatch(exporter, /domain-total|domain-weighted/);
});


test("primary-domain summary columns are budgeted once per root on every auto-fit page", () => {
  for (const width of [900, 1100, 1280, 1600]) {
    const categories = [
      { id: "lecture-a", parentId: "lecture", label: "Lecture / Class Work", summaryCategoryIds: ["lecture-sub"], assessmentIds: Array.from({ length: 17 }, (_, i) => "la" + i) },
      { id: "lecture-b", parentId: "lecture", label: "Lecture / Exams", summaryCategoryIds: ["lecture-sub"], assessmentIds: Array.from({ length: 12 }, (_, i) => "le" + i) },
      { id: "lab-a", parentId: "lab", label: "Lab / Activities", summaryCategoryIds: ["lab-sub"], assessmentIds: Array.from({ length: 8 }, (_, i) => "lb" + i) }
    ];
    const widths = workbookWidths(width);
    const limit = workbookColumnBudget(width);
    const pages = buildWorkbookPages(categories, width);
    for (const page of pages) {
      const rootSummaryCount = new Set(page.segments.map(segment => segment.parentId).filter(Boolean)).size;
      const nestedSummaryCount = new Set(page.segments.flatMap(segment => segment.summaryCategoryIds ?? [])).size;
      const assessmentWidth = page.segments.reduce((sum, segment) =>
        sum + segment.assessmentIds.length * widths.assessment, 0);
      const summaryWidth = (rootSummaryCount * 2 + nestedSummaryCount * 2) * widths.equivalent;
      assert.ok(assessmentWidth + summaryWidth <= limit,
        `width ${width} page ${page.label} exceeds budget by ${assessmentWidth + summaryWidth - limit}px`);
    }
  }
});


test("Record Scores header matrix accounts for each root summary column and unequal category depths", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/lib/scorebook-layout.ts"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const module = { exports: {} };
  new Function("exports", "module", compiled)(module.exports, module);
  const { buildScorebookHeaderLayout } = module.exports;

  const categories = [
    { id: "lecture", parentId: null, sortOrder: 0 },
    { id: "major", parentId: "lecture", sortOrder: 0 },
    { id: "prelim", parentId: "major", sortOrder: 0 },
    { id: "midterm", parentId: "major", sortOrder: 1 },
    { id: "finals", parentId: "major", sortOrder: 2 },
    { id: "self", parentId: "lecture", sortOrder: 1 },
    { id: "quizzes", parentId: "lecture", sortOrder: 2 },
    { id: "lab", parentId: null, sortOrder: 1 },
    { id: "lab-exam", parentId: "lab", sortOrder: 0 },
    { id: "lab-exercises", parentId: "lab", sortOrder: 1 },
    { id: "lab-output", parentId: "lab-exercises", sortOrder: 0 },
    { id: "lab-activity", parentId: "lab-exercises", sortOrder: 1 }
  ];
  const columns = [
    ...["prelim", "midterm", "finals"].flatMap(id => [
      { categoryId: id, kind: "assessment" },
      { categoryId: id, kind: "category-total" },
      { categoryId: id, kind: "equivalent" }
    ]),
    { categoryId: "major", kind: "nested-total" },
    { categoryId: "major", kind: "nested-equivalent" },
    ...["self", "quizzes"].flatMap(id => [
      { categoryId: id, kind: "assessment" },
      { categoryId: id, kind: "category-total" },
      { categoryId: id, kind: "equivalent" }
    ]),
    { categoryId: "lecture", kind: "domain-total" },
    { categoryId: "lecture", kind: "domain-weighted" },
    ...["lab-exam", "lab-output", "lab-activity"].flatMap(id => [
      { categoryId: id, kind: "assessment" },
      { categoryId: id, kind: "category-total" },
      { categoryId: id, kind: "equivalent" }
    ]),
    { categoryId: "lab-exercises", kind: "nested-total" },
    { categoryId: "lab-exercises", kind: "nested-equivalent" },
    { categoryId: "lab", kind: "domain-total" },
    { categoryId: "lab", kind: "domain-weighted" }
  ];
  const layout = buildScorebookHeaderLayout(categories, ["lecture", "lab"], columns);
  assert.equal(layout.columnCount, columns.length);
  assert.equal(layout.rowSpan, layout.maxDepth + 2);
  assert.equal(layout.rows[0].reduce((sum, cell) => sum + cell.colSpan, 0), columns.length);

  const lectureSpan = layout.rows[0].find(cell => cell.kind === "category" && cell.categoryId === "lecture").colSpan;
  const labSpan = layout.rows[0].find(cell => cell.kind === "category" && cell.categoryId === "lab").colSpan;
  assert.equal(lectureSpan, 19);
  assert.equal(labSpan, 13);
  assert.ok(layout.rows[2].some(cell => cell.kind === "nested-total" && cell.categoryId === "major"));
  assert.ok(layout.rows[2].some(cell => cell.kind === "nested-equivalent" && cell.categoryId === "lab-exercises"));
  assert.deepEqual(
    layout.rows[1].map(cell => cell.kind === "category" ? cell.categoryId : cell.kind),
    ["major", "self", "quizzes", "domain-total", "domain-weighted", "lab-exam", "lab-exercises", "domain-total", "domain-weighted"]
  );
  assert.deepEqual(
    layout.bottomColumnIndexes.map(index => columns[index].kind).filter(kind => kind.startsWith("domain-")),
    []
  );

  const grid = Array.from({ length: layout.rowSpan }, () => Array(layout.columnCount).fill(false));
  layout.rows.forEach((row, rowIndex) => {
    let cursor = 0;
    for (const cell of row) {
      while (cursor < layout.columnCount && grid[rowIndex][cursor]) cursor += 1;
      for (let rowOffset = 0; rowOffset < cell.rowSpan; rowOffset += 1) {
        for (let colOffset = 0; colOffset < cell.colSpan; colOffset += 1) {
          const targetRow = rowIndex + rowOffset;
          const targetColumn = cursor + colOffset;
          assert.ok(targetRow < layout.rowSpan && targetColumn < layout.columnCount);
          assert.equal(grid[targetRow][targetColumn], false);
          grid[targetRow][targetColumn] = true;
        }
      }
      cursor += cell.colSpan;
    }
  });

  const bottomRow = layout.rowSpan - 1;
  let cursor = 0;
  for (const columnIndex of layout.bottomColumnIndexes) {
    while (cursor < layout.columnCount && grid[bottomRow][cursor]) cursor += 1;
    assert.equal(cursor, columnIndex, "bottom-level item heading aligns with its body column");
    grid[bottomRow][cursor] = true;
    cursor += 1;
  }
  assert.ok(grid.every(row => row.every(Boolean)), "every header tier covers the full leaf-column grid");
});

test("Record Scores header uses explicit summary subheaders and the same body leaf-column count", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  assert.match(portal, /scorebookHeaderRows\.bottomColumnIndexes\.map/);
  assert.match(portal, /scorebookBodyColumnCount = scorebookDisplayColumns\.length \+ 5/);
  assert.match(portal, /colSpan=\{scorebookBodyColumnCount\}/);
  const tick = String.fromCharCode(96);
  const interpolation = "$" + "{scorebookTableMinWidth}px";
  assert.ok(portal.includes("width: " + tick + interpolation + tick));
  assert.match(portal, /score-sheet-domain-summary-head/);
  assert.match(portal, /kind: "nested-total"/);
  assert.match(portal, /kind: "nested-equivalent"/);
  assert.match(portal, /Total Raw<small>Raw equivalent %/);
  assert.match(portal, /score-sheet-subcategory-placeholder/);
  assert.match(portal, /scope="colgroup"/);
  assert.match(portal, /scope="col"/);
});


test("Record Scores retains entered scores; Final Grades suppress numeric values for INC and DROPPED", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const recordStart = portal.indexOf('{classSection === "record" && <section id="class-section-record"');
  const analyticsStart = portal.indexOf('{classSection === "analytics"', recordStart);
  const recordSection = portal.slice(recordStart, analyticsStart);
  assert.ok(recordStart >= 0 && analyticsStart > recordStart);
  assert.doesNotMatch(recordSection, /hasSpecialRemark|isPassedGradeRemark|mobile-score-status-only/);
  assert.match(recordSection, /className="score-sheet-input"/);
  assert.match(recordSection, /score-sheet-category-equivalent/);
  assert.match(recordSection, /showWeightBreakdown && <tr className="score-sheet-breakdown-row"/);
  assert.match(portal, /const isFinalGradesTab = classSection === "final"/);

  const finalStart = portal.indexOf('{classSection === "final" && <section id="class-section-final"');
  const finalEnd = portal.indexOf(String.fromCharCode(10) + "        </>}", finalStart);
  const finalSection = portal.slice(finalStart, finalEnd);
  assert.match(finalSection, /const suppressNumericGrade = isNumericGradeSuppressedRemark\(currentRemark\)/);
  assert.doesNotMatch(finalSection, /suppressNumericGrade=isFinalGradesTab/);
  assert.doesNotMatch(finalSection, /!passed|passed\?/);
  assert.match(finalSection, /suppressNumericGrade \? "" : total == null/);
  assert.match(finalSection, /suppressNumericGrade \? "" : en\.finalGradeOverride/);
  assert.match(finalSection, /<option value="__AUTO__">\{currentRemark \|\| "Not yet graded"\}<\/option>/);
  assert.doesNotMatch(finalSection, /score-sheet-status-indicator/);
  const grades = fs.readFileSync(path.join(__dirname, "../src/lib/grades.ts"), "utf8");
  assert.match(grades, /if \(value === "DRP" \|\| value === "DROP"\) return "DROPPED"/);

  const contribution = fs.readFileSync(path.join(__dirname, "../src/components/GradeContributionPanel.tsx"), "utf8");
  assert.doesNotMatch(contribution, /Not displayed for|\["INC", "NP", "DROPPED"\]/);
});


test("Record Scores Excel includes raw and weighted columns for the category hierarchy without changing orientation", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const start = portal.indexOf("function downloadGradeSheetXlsx(");
  const end = portal.indexOf("async function downloadFcuGradeXlsx(", start);
  const exporter = portal.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(exporter, /kind: "total-raw"/);
  assert.match(exporter, /calculateCategoryHierarchySummaries/);
  assert.match(exporter, /orientation="landscape"/, "Record Scores stays landscape");
  assert.match(exporter, /fitToWidth="1"/, "existing fit-to-width is retained");
  const panel = fs.readFileSync(path.join(__dirname, "../src/components/GradeContributionPanel.tsx"), "utf8");
  assert.match(panel, /calculateAssessmentBreakdown/);
  assert.match(panel, /component\.rawPercent/);
  assert.match(panel, /component\.equivalentPercent/);
  assert.match(panel, /calculateCategoryHierarchySummaries/);
});
test("class remark selectors share the unique canonical status list", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const grades = fs.readFileSync(path.join(__dirname, "../src/lib/grades.ts"), "utf8");
  const subjectRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"), "utf8");
  assert.match(grades, /value: "INC"/);
  assert.match(grades, /label: "INC", value: "INC"/);
  assert.match(grades, /label: "NP", value: "NP"/);
  assert.match(grades, /label: "DROPPED", value: "DROPPED"/);
  assert.match(grades, /export function normalizeRemark\(/);
  assert.match(grades, /if \(value === "INCOMPLETE"\) return "INC"/);
  assert.match(portal, /CLASS_REMARK_OPTIONS\.map\(option=> <option key=\{option\.value\} value=\{option\.value\}>\{option\.label\}<\/option>\)/);
  assert.doesNotMatch(portal, /<option value="INCOMPLETE"/);
  assert.match(portal, /function gradeRemarkSelectionValue[\s\S]*CLASS_REMARK_OPTIONS\.some/);
  assert.match(portal, /const value = remark \? normalizeGradeRemark\(remark\) : null/);
  assert.match(subjectRoute, /normalizeRemark\(parsed\.data\.remark\)/);
  assert.match(subjectRoute, /isClassRemark\(normalizedRemark\)/);
});

test("Generic and ISO grading-sheet exports normalize remarks to consistent uppercase codes", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const recordScoresStart = portal.indexOf("function downloadGradeSheetXlsx(");
  const recordScoresEnd = portal.indexOf("async function downloadFcuGradeXlsx(", recordScoresStart);
  const recordScores = portal.slice(recordScoresStart, recordScoresEnd);
  assert.match(recordScores, /gradeRemarkExportCode\(enrollment\.remarks \|\| band\?\.remarks\) \|\| "Not yet graded"/, "Record Scores XLSX uses the shared remark formatter");
  const genericStart = portal.indexOf("async function downloadFcuGradeXlsx(");
  const genericEnd = portal.indexOf("function categoryPercent(", genericStart);
  const genericXlsx = portal.slice(genericStart, genericEnd);
  assert.match(genericXlsx, /gradeRemarkExportCode\(enrollment\.remarks \|\| band\?\.remarks \|\| ""\)/, "Generic Final Grades XLSX uses the shared remark formatter");
  assert.ok(portal.includes('gradeRemarkExportCode(enrollment.remarks||band?.remarks||"")'), "Generic print/PDF remarks use the same export mapping");
  assert.equal((portal.match(/gradeRemarkExportCode\(/g) || []).length, 3, "all three Generic export locations normalize remarks");
  const isoRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts"), "utf8");
  assert.match(isoRoute, /gradeRemarkExportCode\(enrollment\.remarks \|\| equivalent\.remarks\)/, "ISO Excel normalizes manual and calculated remarks");
});

test("Edit Components saves update the active class and optionally the teacher default atomically", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const subjectRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"), "utf8");
  const profileRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/profile/route.ts"), "utf8");
  assert.match(portal, /componentSelectionByClassRef\.current\.get\(detail\.id\)/);
  assert.match(portal, /const activeGradeSheetComponents = gradeSheetComponents\.length \? gradeSheetComponents : defaultGradeSheetComponents/);
  assert.match(portal, /saveGradeSheetComponents: selectedComponents, saveAsDefault: true/);
  assert.match(portal, /setDefaultGradeSheetComponentsOverride\(savedComponents\)/);
  assert.match(portal, /setGradeSheetComponents\(savedComponents\)/);
  assert.match(portal, /router\.refresh\(\)/);
  assert.match(portal, /componentSaving==="default"/);
  assert.match(portal, /componentSaving==="class"/);
  assert.match(subjectRoute, /saveAsDefault: z\.boolean\(\)\.optional\(\)\.default\(false\)/);
  assert.match(subjectRoute, /withSchoolPrincipalContextTransaction/);
  assert.match(subjectRoute, /sessionVersion: teacher\.sessionVersion/);
  assert.match(subjectRoute, /FOR UPDATE/);
  assert.match(subjectRoute, /if \(parsed\.data\.saveAsDefault\)[\s\S]*tx\.user\.update/);
  assert.match(subjectRoute, /tx\.subject\.update[\s\S]*tx\.auditEvent\.create/);
  assert.match(profileRoute, /displayed weights do not need to total 100%/);
  assert.doesNotMatch(profileRoute, /percentages must total 100%/);
});


test("grading setup copy lists every semester in the target academic year", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const subjectRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"), "utf8");
  assert.match(portal, /api\/teacher\/subjects\?academicYear=\$\{encodeURIComponent\(detail\.academicYear\)\}/);
  assert.match(portal, /gradingSourceSubjects\.filter\(s=>s\.id!==detail\.id&&s\.academicYear===detail\.academicYear\)/);
  assert.match(portal, /\{s\.academicYear\} · \{s\.term\}/);
  assert.match(subjectRoute, /source\.academicYear !== target\.academicYear/);
});

test("Final Grades workspace displays the same selected components used by grading-sheet exports", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const finalStart = portal.indexOf('classSection === "final" && <section id="class-section-final"');
  const finalEnd = portal.indexOf("</section>}", finalStart);
  const finalWorkspace = portal.slice(finalStart, finalEnd);
  assert.ok(finalStart >= 0 && finalEnd > finalStart);
  assert.match(finalWorkspace, /activeGradeSheetComponents\.map/);
  assert.match(finalWorkspace, /gradeSheetComponentSummary\(detail, en, component\)/);
  assert.match(finalWorkspace, /summary\.rawEquivalentPercent/);
  assert.match(finalWorkspace, /summary\.parentWeightedScore/);
  assert.match(finalWorkspace, />TG</);
  assert.match(finalWorkspace, />FG</);
  assert.match(finalWorkspace, />REMARKS</);
  assert.doesNotMatch(finalWorkspace, /gradeSheetPrimaryDomains|gradeDomainHeading/);
  assert.match(finalWorkspace, /same selected components are used by the existing Generic and ISO grading-sheet exports/);
});

test("Final Grades headers use leaf labels, separated weights, and readable fixed summary columns", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const styles = fs.readFileSync(path.join(__dirname, "../src/app/globals.css"), "utf8");
  const finalStart = portal.indexOf('classSection === "final" && <section id="class-section-final"');
  const finalEnd = portal.indexOf("</section>}", finalStart);
  const finalWorkspace = portal.slice(finalStart, finalEnd);

  assert.match(portal, /function gradeSheetComponentHeaderLabel\(name: string\)/);
  assert.match(finalWorkspace, /gradeSheetComponentHeaderLabel\(component\.name\)/);
  assert.match(finalWorkspace, /grade-sheet-component-weight/);
  assert.match(finalWorkspace, /Total Raw/);
  assert.ok(finalWorkspace.includes("Equivalent ("), "component equivalents identify their assigned weights");
  assert.match(finalWorkspace, /width: "104px"/);
  assert.match(finalWorkspace, /width: "96px"/);
  assert.match(finalWorkspace, /width: "196px"/);
  assert.match(finalWorkspace, /grade-sheet-student-cell/);
  assert.match(finalWorkspace, /grade-sheet-remarks-select/);
  assert.match(styles, /\.final-grades-page \.grade-submission-table th,\s*\.final-grades-page \.grade-submission-table td\s*\{[^}]*vertical-align:\s*middle/s);
  assert.match(styles, /\.final-grades-page \.grade-sheet-component-weight[^\{]*\{[^}]*margin-left/s);
  assert.match(styles, /\.final-grades-page \.grade-sheet-remarks-select[^\{]*\{[^}]*padding-right/s);
  assert.match(styles, /\.portal-layout\[data-bs-theme="dark"\] \.final-grades-page/s);
});

test("Generic and ISO exports shorten nested component labels and compact their header rows", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const recordStart = portal.indexOf("function downloadGradeSheetXlsx(");
  const recordEnd = portal.indexOf("async function downloadFcuGradeXlsx(", recordStart);
  const recordExport = portal.slice(recordStart, recordEnd);
  assert.match(recordExport, /const label = node\.category\.name\.toLocaleUpperCase\(\)/, "hierarchical subcategory headers show only their own label");
  assert.doesNotMatch(recordExport, /path\.slice\(1\)\.join\(" \/ "\)/, "parent paths are not repeated in subcategory headers");
  assert.match(recordExport, /gradeSheetComponentHeaderLabel\(item\.name\)/, "the Record Scores component summary is shortened");
  assert.match(recordExport, /rowNumber === 15 \? 22/, "the shorter Record Scores subcategory row is compact");

  const genericStart = portal.indexOf("async function downloadFcuGradeXlsx(");
  const genericEnd = portal.indexOf("function categoryPercent(", genericStart);
  const generic = portal.slice(genericStart, genericEnd);
  assert.match(generic, /gradeSheetComponentHeaderLabel\(item\.component\.name\)/, "Generic Excel component headings show only the subcategory name");
  assert.match(generic, /rowIndex === 14 \? ' ht="24"/, "Generic Excel shortens its component header row height");

  const printStart = portal.indexOf('<table className="print-grade-table generic-print-grade-table">');
  const printEnd = portal.indexOf("</table>", printStart);
  const printTable = portal.slice(printStart, printEnd);
  assert.match(printTable, /gradeSheetComponentHeaderLabel\(component\.name\)/, "Generic and ISO PDFs show only the subcategory name");

  const isoRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts"), "utf8");
  assert.match(isoRoute, /componentHeaderLabel\(name\)/, "ISO Excel uses a shortened display label");
  assert.match(isoRoute, /isoComponentSummary\(name, subject\.categories/, "ISO calculation still uses the full selected component path");
  const isoPython = fs.readFileSync(path.join(__dirname, "../api/iso_export.py"), "utf8");
  assert.match(isoPython, /worksheet\.row_dimensions\[11\]\.height = 26/, "ISO Excel uses a compact table header row");
});

test("grading component validation accepts long nested category paths", () => {
  const subjectRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/route.ts"), "utf8");
  const profileRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/profile/route.ts"), "utf8");
  assert.match(subjectRoute, /name: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(4000\)/);
  assert.match(profileRoute, /defaultGradeSheetComponents: z\.array\(z\.object\(\{ name: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(4000\)/);
});


test("Final Grades workspace and all grading-sheet exports display raw two-decimal Total Grade", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const finalStart = portal.indexOf('classSection === "final" && <section id="class-section-final"');
  const finalEnd = portal.indexOf("</section>}", finalStart);
  const finalWorkspace = portal.slice(finalStart, finalEnd);
  assert.match(finalWorkspace, /const total = breakdown\.rawTotalPercent/, "the Final Grades workspace displays the raw total");
  assert.match(finalWorkspace, /findEquivalentBand\(total, detail\.gradeBands\)/, "equivalency lookup applies the shared whole-number rule to the raw total");
  assert.match(finalWorkspace, /total\.toFixed\(2\)/, "the visible Final Grades total has two decimals");

  const genericStart = portal.indexOf("async function downloadFcuGradeXlsx(");
  const genericEnd = portal.indexOf("function categoryPercent(", genericStart);
  const generic = portal.slice(genericStart, genericEnd);
  assert.match(generic, /gradeSheetEnrollmentBreakdown\(detail, enrollment\)/, "Generic Final Grades Excel uses the shared grade engine");
  assert.match(generic, /findEquivalentBand\(rawTotalPercent, detail\.gradeBands\)/, "Generic Excel selects FG from the raw percentage using the shared whole-number rule");
  assert.match(generic, /Number\(rawTotalPercent\.toFixed\(2\)\), style: 10/, "the Generic workbook stores the raw two-decimal total");
  assert.match(generic, /numFmtId="165" formatCode="0\.00/, "the Generic workbook displays Total Grade to two decimals");

  const printStart = portal.indexOf('<table className="print-grade-table generic-print-grade-table">');
  const printEnd = portal.indexOf("</table>", printStart);
  const printTable = portal.slice(printStart, printEnd);
  assert.match(printTable, /gradeSheetEnrollmentBreakdown\(detail,enrollment\)/, "print/PDF totals use the shared grade engine");
  assert.match(printTable, /findEquivalentBand\(rawTotalPercent,\s*detail\.gradeBands\)/, "Generic PDF selects FG from the raw percentage using the shared whole-number rule");
  assert.match(printTable, /rawTotalPercent\.toFixed\(2\)/, "Generic and ISO PDFs display the raw two-decimal total");

  const isoRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts"), "utf8");
  assert.match(isoRoute, /calculateGradeBreakdown\(subject\.categories\.map/, "ISO Excel uses the official grade engine");
  assert.match(isoRoute, /const totalPercent = breakdown\.rawTotalPercent/, "ISO Excel exports the two-decimal raw total");
  assert.match(isoRoute, /equivalentFromBands\(totalPercent, subject\.gradeBands\)/, "ISO Excel FG lookup uses the raw total and shared whole-number rule");
  const gradeLibrary = fs.readFileSync(path.join(__dirname, "../src/lib/grades.ts"), "utf8");
  assert.match(gradeLibrary, /return Math\.round\(rawGrade \+ Number\.EPSILON\)/, "the shared equivalency helper rounds to a whole number");
  assert.match(isoRoute, /isNumericGradeSuppressedRemark\(enrollment\.remarks\)/, "ISO Excel suppresses numeric grades for INC and DROPPED");

  const isoPython = fs.readFileSync(path.join(__dirname, "../api/iso_export.py"), "utf8");
  assert.match(isoPython, /if "TOTAL GRADE" in heading:[\s\S]{0,180}cell\.number_format = "0\.00%"/, "ISO Excel displays two decimals");
});

test("Record Scores and student summaries retain their separate one-decimal presentation", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const contribution = fs.readFileSync(path.join(__dirname, "../src/components/GradeContributionPanel.tsx"), "utf8");
  const simulator = fs.readFileSync(path.join(__dirname, "../src/components/GradeWhatIfSimulator.tsx"), "utf8");
  const finalStart = portal.indexOf('classSection === "final" && <section id="class-section-final"');
  const finalEnd = portal.indexOf("</section>}", finalStart);
  const finalWorkspace = portal.slice(finalStart, finalEnd);
  assert.ok(portal.includes("enrollment.finalPercent.toFixed(1)"), "Record Scores retains its existing on-screen precision");
  assert.ok(!finalWorkspace.includes("total.toFixed(1)"), "Final Grades does not reveal the rounded lookup percentage");
  assert.ok(portal.includes("match.finalPercent.toFixed(1)"));
  assert.ok(portal.includes("g.percent.toFixed(1)"));
  assert.ok(portal.includes("grade.percent.toFixed(1)"));
  assert.ok(contribution.includes("breakdown.totalPercent.toFixed(1)"));
  assert.ok(simulator.includes("value.toFixed(1)}%"));
  assert.ok(portal.includes("contribution.toFixed(2)"), "individual component contributions retain two decimals");
});



test("Generic and ISO exports keep student-name columns compact and wrap long names", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const helperStart = portal.indexOf("function gradeSheetStudentNameColumnWidth(");
  const helperEnd = portal.indexOf("\nfunction gradeSheetComponentHeaderLabel(", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "student-name export layout helpers are present");
  const helperSource = portal.slice(helperStart, helperEnd);
  const compiled = ts.transpileModule(helperSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {};
  vm.runInNewContext(compiled + "\nthis.nameWidth = gradeSheetStudentNameColumnWidth; this.namePercent = gradeSheetStudentNameColumnPercent; this.rowHeight = gradeSheetStudentNameRowHeight;", context);

  const shortNames = [{ studentName: "SANTOS, JOHN A." }];
  const longNames = [{ studentName: "DELA CRUZ, CHRISTOPHER ALEXANDER VILLANUEVA SANTOS" }];
  assert.equal(context.nameWidth(shortNames), 24);
  assert.equal(context.nameWidth(longNames), 24, "Generic Excel keeps the name column compact for exceptionally long names");
  assert.equal(context.namePercent(shortNames), 20);
  assert.equal(context.namePercent(longNames), 20, "Generic and ISO PDFs reserve 20% for names");
  assert.ok(context.rowHeight(longNames[0].studentName, context.nameWidth(longNames)) > 20, "wrapped Generic Excel names get additional row height");

  const genericStart = portal.indexOf("async function downloadFcuGradeXlsx(");
  const genericEnd = portal.indexOf("function categoryPercent(", genericStart);
  const generic = portal.slice(genericStart, genericEnd);
  assert.match(generic, /const studentNameWidth = gradeSheetStudentNameColumnWidth\(\)/);
  assert.match(generic, /width="' \+ studentNameWidth \+ '"/);
  assert.match(generic, /gradeSheetStudentNameRowHeight\(displayStudentName\(detail\.enrollments\[rowIndex - 16\]\)/);

  const printStart = portal.indexOf('<table className="print-grade-table generic-print-grade-table">');
  const printEnd = portal.indexOf("</table>", printStart);
  const printTable = portal.slice(printStart, printEnd);
  assert.match(printTable, /generic-print-student-name/);
  assert.match(printTable, /gradeSheetStudentNameColumnPercent\(\)/);
  assert.match(portal, /generic-print-grade-table th:nth-child\(2\),\.generic-print-grade-table td:nth-child\(2\) \{ width:20%; max-width:180px/);
  assert.match(portal, /generic-print-grade-table \.generic-print-student-name \{[^}]*overflow-wrap:anywhere/);

  const isoPython = fs.readFileSync(path.join(__dirname, "../api/iso_export.py"), "utf8");
  assert.match(isoPython, /student_name_width = 24/);
  assert.match(isoPython, /characters_per_line = max\(12, student_name_width - 4\)/);
  assert.match(isoPython, /worksheet\.row_dimensions\[row_offset\]\.height = min\(68, 22 \+ \(line_count - 1\) \* 12\)/);
});
