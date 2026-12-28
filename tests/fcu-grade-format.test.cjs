const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync("src/components/Portal.tsx", "utf8");
const start = source.indexOf("async function downloadFcuGradeXlsx(");
const end = source.indexOf("function categoryPercent(", start);
assert.ok(start > 0 && end > start, "FCU exporter is present");
const sortStart = source.indexOf("function sortWorksheetRowCells(");
const sortEnd = source.indexOf("function crc32(", sortStart);
assert.ok(sortStart >= 0 && sortEnd > sortStart, "shared worksheet cell sorter is present");
const compiledSorter = ts.transpileModule(source.slice(sortStart, sortEnd), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
}).outputText;
const compiledNameLayout = (() => {
  const nameStart = source.indexOf("function gradeSheetStudentNameColumnWidth(");
  const nameEnd = source.indexOf("\nfunction gradeSheetComponentHeaderLabel(", nameStart);
  assert.ok(nameStart >= 0 && nameEnd > nameStart, "student-name layout helpers are present");
  return ts.transpileModule(source.slice(nameStart, nameEnd), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
})();
const compiledExporter = ts.transpileModule(source.slice(start, end), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
}).outputText;
const compiled = compiledSorter + "\n" + compiledNameLayout + "\n" + compiledExporter;

const columns = index => {
  let n = index + 1, value = "";
  while (n) { n--; value = String.fromCharCode(65 + n % 26) + value; n = Math.floor(n / 26); }
  return value;
};
const escape = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

async function generate(categories, enrollments, components, gradeBands = [{ minPercent: 75, finalGrade: "2.00", remarks: "PASSED" }]) {
  let saved;
  const context = {
    Uint8Array, Number, String, Math, Set, console, Blob, TextEncoder,
    displayStudentName: enrollment => enrollment?.displayName || enrollment?.studentName || "",
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
    window: { setTimeout() {} },
    setTimeout() {},
    zipStored: files => { saved = files; return Uint8Array.from([80, 75]); },
    excelColumn: columns,
    xmlEscape: escape,
    weightedCategoryPercent: (enrollment, category) => enrollment.equivalents[category.id] ?? null,
    gradeSheetAttendancePercent: (detail, enrollment, categoryId) => enrollment.attendancePercent?.[categoryId] ?? null,
    gradeSheetEnrollmentBreakdown: (detail, enrollment) => ({ rawTotalPercent: enrollment.rawTotalPercent ?? enrollment.finalPercent }),
    gradeSheetComponentHeaderLabel: name => String(name).split(" / ").map(segment => segment.trim()).filter(Boolean).at(-1) || String(name).trim(),
    gradeSheetComponentSummary: (detail, enrollment, component) => {
      const category = detail.categories.find(item => item.name.trim().toLocaleLowerCase() === component.name.trim().toLocaleLowerCase());
      const rawEquivalentPercent = category?.name.toLocaleLowerCase().includes("attendance")
        ? enrollment.attendancePercent?.[category.id] ?? null
        : enrollment.equivalents?.[category?.id] ?? null;
      return {
        rawEquivalentPercent,
        parentWeightedScore: rawEquivalentPercent === null || rawEquivalentPercent === undefined
          ? null
          : Number((rawEquivalentPercent * component.percentage / 100).toFixed(2))
      };
    },
    gradeRemarkExportCode: remark => {
      const value = String(remark ?? "").trim().toUpperCase();
      if (value === "DROPPED") return "DRP";
      if (value === "FAILED" || value === "FAIL" || value === "NOT PASSED") return "FAIL";
      if (value === "INCOMPLETE") return "INC";
      if (value === "PASS") return "PASSED";
      return value;
    },
    findEquivalentBand: (percent, bands) => {
      if (percent === null) return null;
      const rounded = Math.round(percent + Number.EPSILON);
      return [...bands].sort((a, b) => b.minPercent - a.minPercent).find(band => rounded >= band.minPercent) ?? null;
    },
    isNumericGradeSuppressedRemark: remark => ["INC", "INCOMPLETE", "DROPPED", "DRP", "DROP"].includes(String(remark ?? "").trim().toUpperCase())
  };
  vm.runInNewContext(compiled + "\nthis.generateGradeFile = downloadFcuGradeXlsx;", context);
  const detail = {
    code: "ECE 16", title: "Design 1/Capstone Project 1",
    classId: "BSECE 4", term: "First Semester", academicYear: "2026-2027",
    categories, enrollments,
    assessments: [],
    gradeBands
  };
  await context.generateGradeFile("demo.xlsx", "FCU Grading Sheet", detail, categories, "Faculty Example", "Instructor", "Dean Example", "Dean", components, Uint8Array.from([137, 80, 78, 71]));
  assert.ok(saved, "xlsx files created");
  return Object.fromEntries(saved.map(file => [file.name, file.content]));
}
const student = (name, equivalents, finalPercent = 95, remarks = "", studentNumber = "2023-0001", rawTotalPercent = finalPercent) => ({
  studentName: name, displayName: name.toLocaleUpperCase("en-PH"), studentNumber, equivalents, finalPercent, rawTotalPercent, finalGradeOverride: null, remarks
});

test("all hand-built OOXML worksheet rows sort cells by ascending column reference", () => {
  const sortStart = source.indexOf("function sortWorksheetRowCells(");
  const sortEnd = source.indexOf("function crc32(", sortStart);
  assert.ok(sortStart >= 0 && sortEnd > sortStart, "shared OOXML cell sorter is present");
  const compiledSorter = ts.transpileModule(source.slice(sortStart, sortEnd), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {};
  vm.runInNewContext(compiledSorter + ";this.sortWorksheetRowCells = sortWorksheetRowCells;", context);

  const scrambled = [
    '<c r="D12" t="inlineStr"><is><t>D</t></is></c>',
    '<c r="A12" t="inlineStr"><is><t>A</t></is></c>',
    '<c r="C12" t="inlineStr"><is><t>C</t></is></c>',
    '<c r="B12" t="inlineStr"><is><t>B</t></is></c>'
  ].join("");
  const sorted = context.sortWorksheetRowCells(scrambled);
  assert.deepEqual(Array.from(sorted.matchAll(/<c r="([A-Z]+[0-9]+)"/g), match => match[1]), ["A12", "B12", "C12", "D12"]);
  assert.ok(source.includes("sortWorksheetRowCells(row.map("), "the simple worksheet XML builder uses the shared sorter");
  assert.ok(source.includes("sortWorksheetRowCells(values.map("), "the styled worksheet XML builder uses the shared sorter");
});

test("OOXML ZIP writer encodes XML as UTF-8 and writes valid uncompressed ZIP records", () => {
  const start = source.indexOf("function crc32(");
  const end = source.indexOf("\nfunction downloadXlsx(", start);
  assert.ok(start > 0 && end > start, "CRC and ZIP writer helpers are present");
  const compiledZip = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = { Uint8Array, DataView, TextEncoder, Math, Number, Error };
  vm.runInNewContext(compiledZip + "\nthis.writeZip = zipStored; this.calculateCrc32 = crc32;", context);

  const xmlFiles = [
    {
      name: "[Content_Types].xml",
      content: '<?xml version="1.0" encoding="UTF-8"?><Types><Default Extension="xml" ContentType="application/xml"/></Types>'
    },
    {
      name: "xl/worksheets/sheet1.xml",
      content: '<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row><c>Filamér Christian University — Roxas City, Capiz</c></row><row><c>REGISTRAR’S OFFICE · ACUCA</c></row></sheetData></worksheet>'
    },
    {
      name: "xl/styles.xml",
      content: '<?xml version="1.0" encoding="UTF-8"?><styleSheet><fonts count="1"/></styleSheet>'
    }
  ];
  const archive = context.writeZip(xmlFiles);
  assert.ok(archive instanceof Uint8Array, "ZIP writer returns raw Uint8Array bytes");
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const endOffset = archive.byteLength - 22;
  assert.equal(view.getUint32(endOffset, true), 0x06054b50, "EOCD signature is present");
  const entryCount = view.getUint16(endOffset + 10, true);
  const centralSize = view.getUint32(endOffset + 12, true);
  const centralOffset = view.getUint32(endOffset + 16, true);
  assert.equal(entryCount, xmlFiles.length);
  assert.equal(centralOffset + centralSize, endOffset, "central directory ends immediately before EOCD");

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries = new Map();
  let centralCursor = centralOffset;
  for (let index = 0; index < entryCount; index++) {
    assert.equal(view.getUint32(centralCursor, true), 0x02014b50, "central-directory signature is valid");
    const flags = view.getUint16(centralCursor + 8, true);
    const method = view.getUint16(centralCursor + 10, true);
    const crc = view.getUint32(centralCursor + 16, true);
    const compressedSize = view.getUint32(centralCursor + 20, true);
    const uncompressedSize = view.getUint32(centralCursor + 24, true);
    const nameLength = view.getUint16(centralCursor + 28, true);
    const extraLength = view.getUint16(centralCursor + 30, true);
    const commentLength = view.getUint16(centralCursor + 32, true);
    const localOffset = view.getUint32(centralCursor + 42, true);
    const nameBytes = archive.subarray(centralCursor + 46, centralCursor + 46 + nameLength);
    const name = decoder.decode(nameBytes);

    assert.equal(flags, 0x0800, name + " declares UTF-8 filenames");
    assert.equal(method, 0, name + " uses ZIP STORE (uncompressed) mode");
    assert.equal(compressedSize, uncompressedSize, name + " stores raw bytes without compression");

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, name + " has a valid local-header signature");
    assert.equal(view.getUint16(localOffset + 6, true), flags, name + " local flags match central flags");
    assert.equal(view.getUint16(localOffset + 8, true), method, name + " local compression method is STORE");
    assert.equal(view.getUint32(localOffset + 14, true), crc, name + " local CRC matches central CRC");
    assert.equal(view.getUint32(localOffset + 18, true), compressedSize);
    assert.equal(view.getUint32(localOffset + 22, true), uncompressedSize);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    assert.equal(localNameLength, nameLength);
    assert.equal(decoder.decode(archive.subarray(localOffset + 30, localOffset + 30 + localNameLength)), name);

    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = archive.subarray(dataStart, dataStart + uncompressedSize);
    assert.equal(context.calculateCrc32(data), crc, name + " CRC-32 matches its UTF-8 payload");
    entries.set(name, decoder.decode(data));
    centralCursor += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(centralCursor, centralOffset + centralSize, "all central-directory bytes are accounted for");
  for (const file of xmlFiles) {
    assert.equal(entries.get(file.name), file.content, file.name + " round-trips byte-for-byte as UTF-8");
  }
  assert.match(entries.get("xl/worksheets/sheet1.xml"), /Filamér Christian University — Roxas City, Capiz/);
  assert.match(entries.get("xl/worksheets/sheet1.xml"), /REGISTRAR’S OFFICE · ACUCA/);
});

test("FCU final-grade export uses the exact configured components and their weights", async () => {
  const components = [
    { name: "EXAM", percentage: 50 },
    { name: "ACT", percentage: 40 },
    { name: "ARP", percentage: 10 }
  ];
  const cats = components.map(item => ({ id: item.name, name: item.name, weight: item.percentage }));
  const files = await generate(cats, [
    student("Example Student", { EXAM: 80, ACT: 90, ARP: 100 }, 86),
    student("Incomplete Student", { EXAM: null, ACT: null, ARP: null }, null, "INC", "2023-0002")
  ], components);
  const sheet = files["xl/worksheets/sheet1.xml"];
  const styles = files["xl/styles.xml"];
  assert.match(sheet, /<mergeCell ref="A1:K9"/);
  assert.match(sheet, /<pageSetup paperSize="14" orientation="portrait" fitToWidth="1"/);
  assert.match(sheet, /showGridLines="0" zoomScale="90"/);
  assert.match(sheet, /<selection pane="bottomLeft" activeCell="A17"/);
  assert.match(sheet, /<c r="A15"[^>]*><is><t xml:space="preserve"><\/t><\/is><\/c>/);
  assert.match(sheet, /<c r="B15"[^>]*>.*?NAME OF STUDENTS/s);
  assert.match(sheet, /<c r="C15"[^>]*>.*?EXAM · TOTAL RAW/s);
  assert.match(sheet, /<c r="D15"[^>]*>.*?EQUIVALENT \(50%\)/s);
  assert.match(sheet, /<c r="E15"[^>]*>.*?ACT · TOTAL RAW/s);
  assert.match(sheet, /<c r="F15"[^>]*>.*?EQUIVALENT \(40%\)/s);
  assert.match(sheet, /<c r="G15"[^>]*>.*?ARP · TOTAL RAW/s);
  assert.match(sheet, /<c r="H15"[^>]*>.*?EQUIVALENT \(10%\)/s);
  assert.match(sheet, /<c r="I15"[^>]*>.*?TOTAL GRADE/s);
  assert.match(sheet, /<c r="J15"[^>]*>.*?FINAL GRADE/s);
  assert.match(sheet, /<c r="K15"[^>]*>.*?REMARKS/s);
  assert.match(sheet, /<c r="A17"[^>]*>.*?1\./s);
  assert.match(sheet, /<c r="B17"[^>]*>.*?EXAMPLE STUDENT/s);
  assert.match(sheet, /<c r="C17"[^>]*><v>80<\/v>/, "Total Raw is visible before weighting");
  assert.match(sheet, /<c r="D17"[^>]*><v>40<\/v>/, "Equivalent applies the configured 50% weight");
  assert.match(sheet, /<c r="E17"[^>]*><v>90<\/v>/);
  assert.match(sheet, /<c r="F17"[^>]*><v>36<\/v>/);
  assert.match(sheet, /<c r="G17"[^>]*><v>100<\/v>/);
  assert.match(sheet, /<c r="H17"[^>]*><v>10<\/v>/);
  assert.match(sheet, /<c r="I17"[^>]*s="10"[^>]*><v>86<\/v>/, "Total Grade uses the one-decimal numeric style");
  assert.match(styles, /numFmtId="165" formatCode="0\.00&quot;%&quot;"/, "Total Grade displays two decimal places");
  assert.match(styles, /numFmtId="164" formatCode="0\.00&quot;%&quot;"/, "component contributions retain two decimal places");
  assert.match(sheet, /<c r="J17"[^>]*>.*?2\.00/s);
  assert.match(sheet, /<c r="K18"[^>]*>.*?INC/s);
  assert.doesNotMatch(sheet, /<c r="C18"[^>]*><v>/);
  assert.match(styles, /numFmtId="164"/);
  assert.match(styles, /<sz val="9"\/>/);
  assert.ok(files["xl/drawings/drawing1.xml"]);
  assert.ok(files["xl/media/image1.png"]);
  assert.doesNotMatch(sheet, /2023-0001|2023-0002/);
  assert.match(sheet, /<c r="A18"[^>]*>.*?2\./s);
  assert.match(sheet, /<col min="1" max="1" width="6"/);
  assert.match(sheet, /<col min="2" max="2" width="24"/);
  assert.match(sheet, /<col min="3" max="8" width="13"/);
  assert.match(sheet, /<col min="9" max="9" width="14"/);
  assert.match(sheet, /<col min="10" max="10" width="11"/);
  assert.match(sheet, /<col min="11" max="11" width="18"/);
});

test("Generic Final Grades workbook shows only the leaf category name in component headings", async () => {
  const categories = [
    { id: "laboratory", parentId: null, name: "Laboratory", weight: 40, conversionBase: 50 },
    { id: "exam", parentId: "laboratory", name: "EXAM", weight: 40, conversionBase: 50 }
  ];
  const components = [{ name: "Laboratory / EXAM", percentage: 40 }];
  const files = await generate(categories, [
    student("Example Student", { exam: 85 }, 85)
  ], components);
  const sheet = files["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /<c r="C15"[^>]*>.*?EXAM · TOTAL RAW/s, "the raw component header displays only EXAM");
  assert.doesNotMatch(sheet, /Laboratory \/ EXAM · TOTAL RAW/, "the parent name is not repeated in the component header");
  assert.match(sheet, /<row r="15" ht="24"/, "the Generic component-header row uses the compact height");
});

test("Generic final-grade export displays raw totals and suppresses numeric grades for INC and DROPPED only", async () => {
  const components = [
    { name: "EXAM", percentage: 50 },
    { name: "ACT", percentage: 40 },
    { name: "ARP", percentage: 10 }
  ];
  const cats = components.map(item => ({ id: item.name, name: item.name, weight: item.percentage }));
  const files = await generate(cats, [
    student("NP Student", { EXAM: 80, ACT: 90, ARP: 100 }, 83.8, "NP"),
    student("INC Student", { EXAM: 80, ACT: 90, ARP: 100 }, 83.8, "INC", "2023-0002"),
    student("Dropped Student", { EXAM: 80, ACT: 90, ARP: 100 }, 83.8, "DROPPED", "2023-0003")
  ], components);
  const sheet = files["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /<c r="I17"[^>]*s="10"[^>]*><v>83\.8<\/v>/, "NP retains its official one-decimal Total Grade");
  assert.match(sheet, /<c r="J17"[^>]*>.*?2\.00/s, "NP retains its configured final-grade equivalent");
  assert.match(sheet, /<c r="C17"[^>]*><v>80<\/v>/, "NP retains component Total Raw");
  assert.match(sheet, /<c r="D17"[^>]*><v>40<\/v>/, "NP retains component Equivalent");
  assert.doesNotMatch(sheet, /<c r="C18"[^>]*><v>/, "INC raw component values are suppressed");
  assert.doesNotMatch(sheet, /<c r="D18"[^>]*><v>/, "INC equivalent component values are suppressed");
  assert.doesNotMatch(sheet, /<c r="I18"[^>]*><v>/, "INC does not receive a numeric Total Grade");
  assert.doesNotMatch(sheet, /<c r="J18"[^>]*>.*?2\.00/s, "INC does not receive a numeric final-grade equivalent");
  assert.doesNotMatch(sheet, /<c r="I19"[^>]*><v>/, "DROPPED does not receive a numeric Total Grade");
  assert.doesNotMatch(sheet, /<c r="J19"[^>]*>.*?2\.00/s, "DROPPED does not receive a numeric final-grade equivalent");
});

test("Generic export normalizes title-case grade-band remarks and honors manual remark overrides", async () => {
  const components = [{ name: "EXAM", percentage: 100 }];
  const categories = [{ id: "EXAM", name: "EXAM", weight: 100 }];
  const files = await generate(categories, [
    student("Calculated remark", { EXAM: 90 }, 90),
    student("Manual remark", { EXAM: 50 }, 50, "PASSED", "2023-0002")
  ], components, [
    { minPercent: 75, finalGrade: "2.00", remarks: "Passed" },
    { minPercent: 0, finalGrade: "5.00", remarks: "Failed" }
  ]);
  const sheet = files["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /<c r="G17"[^>]*>.*?PASSED/s, "calculated Passed is exported as PASSED");
  assert.match(sheet, /<c r="G18"[^>]*>.*?PASSED/s, "a manual PASSED remark takes precedence over the calculated Failed band");
});

test("FCU final-grade export displays raw total and rounds only for equivalent lookup", async () => {
  const components = [
    { name: "EXAM", percentage: 50 },
    { name: "ACT", percentage: 40 },
    { name: "ARP", percentage: 10 }
  ];
  const cats = components.map(item => ({ id: item.name, name: item.name, weight: item.percentage }));
  const files = await generate(cats, [
    student("Boundary Student", { EXAM: 82.96, ACT: null, ARP: null }, 83.0, "", "2023-0004", 82.96)
  ], components, [
    { minPercent: 83.0, finalGrade: "2.25", remarks: "PASSED" },
    { minPercent: 80.0, finalGrade: "2.50", remarks: "PASSED" },
    { minPercent: 0.0, finalGrade: "5.00", remarks: "FAILED" }
  ]);
  const sheet = files["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /<c r="I17"[^>]*s="10"[^>]*><v>82\.96<\/v>/, "the exported Total Grade uses the raw value");
  assert.match(sheet, /<c r="J17"[^>]*>.*?2\.25/s, "the equivalent uses the 83.0 lookup boundary");
});

test("Generic PDF export is offered only once inside the export dropdown", () => {
  assert.match(source, /<strong>Save \/ Print Generic PDF<\/strong>/, "the Generic dropdown retains its PDF option");
  assert.match(source, /"Download Generic Excel Sheet"/, "the Generic dropdown retains its idle Excel option label");
  assert.match(source, /Generating Excel file…/, "the Generic dropdown exposes its loading label");
  assert.doesNotMatch(source, /<button className="btn btn-outline-primary" onClick=\{\(\) => printFinalGradesPdf\("generic"\)\}>Save \/ Print Generic PDF<\/button>/, "the duplicate standalone PDF button is removed");
});

test("ISO Excel export uses dynamic class metadata and omits student-number columns", () => {
  const route = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts", "utf8");
  assert.match(route, /const headers = \[\s*"NO\.",\s*"NAME OF STUDENTS",\s*\.\.\.assessmentHeaders/);
  assert.doesNotMatch(route, /"Student Number"/);
  assert.match(route, /sortRosterBySurname\(subject\.enrollments, directoryNames\)/, "the internal Student Directory lookup controls surname ordering");
  const exportRowsStart = route.indexOf("const rows: unknown[][] = orderedEnrollments.map(");
  const exportRowsEnd = route.indexOf("\n\n  const logoBytes", exportRowsStart);
  assert.ok(exportRowsStart >= 0 && exportRowsEnd > exportRowsStart, "the workbook row projection is present");
  assert.doesNotMatch(route.slice(exportRowsStart, exportRowsEnd), /studentNumber/, "student numbers are used only for internal ordering and never included in the ISO workbook");
  assert.match(route, /courseCode: subject\.code/);
  assert.match(route, /courseTitle: subject\.title/);
  assert.match(route, /id: subject\.id/);
  assert.match(route, /semester: subject\.term/);
  assert.match(route, /academicYear: subject\.academicYear/);
  assert.match(route, /classId: resolveClassId\(subject\)/);
  assert.doesNotMatch(route, /sectionName: resolveSectionName/);
  assert.match(route, /calculateGradeBreakdown\(subject\.categories\.map/, "ISO export uses the shared official grade engine");
  assert.match(route, /isoComponentSummary\(name, subject\.categories/, "ISO export populates the raw and weighted component equivalents");
  assert.match(route, /const totalPercent = breakdown\.rawTotalPercent/, "ISO exports the raw two-decimal Total Grade");
  assert.match(route, /suppressNumericGrade \|\| totalPercent === null \? "" : totalPercent \/ 100/, "ISO Total Grade is omitted for INC and DROPPED");
  assert.match(route, /suppressNumericGrade \? "" : enrollment\.finalGradeOverride \?\? equivalent\.finalGrade/, "ISO final-grade equivalent is omitted for INC and DROPPED");
  assert.match(route, /isNumericGradeSuppressedRemark\(enrollment\.remarks\)/, "ISO export shares the canonical INC/DROPPED suppression rule");
  assert.match(route, /return score\?\.points \?\? score\?\.remark \?\? ""/);
  assert.match(route, /const components = parsed\.data\.componentNames\.flatMap(?:<[^>]+>)?\(name =>/);
  assert.match(route, /suppressNumericGrade \? "" : enrollment\.finalGradeOverride \?\? equivalent\.finalGrade/);
  assert.match(route, /gradeRemarkExportCode\(enrollment\.remarks \|\| equivalent\.remarks\)/);
});

test("ISO Excel export uses the authenticated Python openpyxl generator", () => {
  const pythonSource = fs.readFileSync("api/iso_export.py", "utf8");
  const endpoint = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts", "utf8");
  const profileRoute = fs.readFileSync("src/app/api/profile/route.ts", "utf8");
  const prismaSchema = fs.readFileSync("prisma/schema.prisma", "utf8");
  const signatoryMigration = fs.readFileSync("prisma/migrations/20261124000200_teacher_profile_signatory_titles/migration.sql", "utf8");
  assert.doesNotMatch(source, /function downloadIsoXlsx\(/, "the handwritten ISO OOXML writer is removed");
  assert.match(source, /renderIsoExcelSealPng\(\)/);
  assert.doesNotMatch(source, /renderIsoExcelLogoBlockPng/);
  assert.match(source, /ctx\.arc\(80, 80, 76/);
  assert.match(source, /loadGradeHeaderLogo\(schoolLogoPath\)/);
  assert.doesNotMatch(source.slice(source.indexOf("async function renderIsoExcelSealPng"), source.indexOf("async function exportIsoGradesExcel")), /departmentLogoPath/);
  assert.match(source, /ctx\.drawImage\(schoolLogo, sourceX, sourceY, cropSize, cropSize, 4, 4, 152, 152\)/);
  assert.doesNotMatch(source.slice(source.indexOf("async function renderIsoExcelSealPng"), source.indexOf("async function exportIsoGradesExcel")), /fillText\(/);
  assert.match(source, /componentNames: activeGradeSheetComponents\.map/);
  assert.match(source, /\/iso-export/);
  assert.match(source, /window\.btoa\(binary\)/);
  assert.match(source, /response\.blob\(\)/);
  assert.match(pythonSource, /from openpyxl import Workbook/);
  assert.match(pythonSource, /column_count = max\(7, len\(headers\)/, "active column count is computed before header layout");
  assert.match(pythonSource, /center_end_column = column_count - 2/);
  assert.match(pythonSource, /metadata_label_column = column_count - 1/);
  assert.match(pythonSource, /metadata_value_column = column_count/);
  assert.match(pythonSource, /_merge_with_border\(worksheet, "A1:A4", THIN_BORDER\)/);
  assert.match(pythonSource, /_merge_with_border\(worksheet, "B1:B4", THIN_BORDER\)/);
  assert.match(pythonSource, /"C\{0\}:\{1\}\{0\}"\.format\(row_number, center_end_letter\)/);
  assert.match(pythonSource, /enumerate\(\(32, 24, 24, 22\), start=1\)/);
  assert.match(pythonSource, /wrap_text=False, shrink_to_fit=True/);
  assert.match(pythonSource, /CellRichText/);
  assert.match(pythonSource, /InlineFont\(rFont="Arial", sz=11, b=True\)/);
  assert.match(pythonSource, /InlineFont\(rFont="Arial", sz=8\.5, i=True\)/);
  assert.match(pythonSource, /"FORM NAME:\\n"/);
  assert.match(pythonSource, /"FORM NO\.:\\n"/);
  assert.match(pythonSource, /"REVISION NO\.: "/);
  assert.match(pythonSource, /metadata = \(/);
  assert.match(pythonSource, /"Effectivity:"/);
  assert.match(pythonSource, /"Issuing Office:"/);
  assert.match(pythonSource, /"Page No\."/);
  assert.match(pythonSource, /column_dimensions\[get_column_letter\(metadata_label_column\)\]\.width = 18/);
  assert.match(pythonSource, /column_dimensions\[get_column_letter\(metadata_value_column\)\]\.width = 22/);
  assert.match(pythonSource, /worksheet\.merge_cells\("D7:G7"\)/);
  assert.match(pythonSource, /_set_literal\(worksheet\["A8"\], "Class I\.D\."\)/);
  assert.match(pythonSource, /METADATA_BOTTOM_BORDER/);
  assert.match(pythonSource, /image\.width = 80/);
  assert.match(pythonSource, /image\.height = 80/);
  assert.match(pythonSource, /OneCellAnchor/);
  assert.match(pythonSource, /cell\.number_format = "0\.00%"/, "the ISO workbook displays the raw total to two decimals");
  assert.match(pythonSource, /cell\.number_format = "0\.00%"/, "component percentages retain two decimals");
  assert.match(pythonSource, /Percentage columns are passed as fractions/);
  assert.match(pythonSource, /def _normalize_signature_name/);
  assert.match(pythonSource, /signature_space_rows = range\(signature_label_row \+ 1, signature_label_row \+ 4\)/);
  assert.match(pythonSource, /signature_name_row = signature_label_row \+ 4/);
  assert.match(pythonSource, /signature_position_row = signature_label_row \+ 5/);
  assert.match(pythonSource, /clean_header\["teacherPosition"\]/);
  assert.match(pythonSource, /clean_header\["notedByPosition"\]/);
  assert.match(pythonSource, /teacher_name = _normalize_signature_name\(clean_header\["submittedBy"\]\)/);
  assert.match(pythonSource, /noted_by_name = _normalize_signature_name\(clean_header\["notedByName"\]\)/);
  assert.doesNotMatch(pythonSource, /class_metadata\.get\("(?:teacherName|notedByName)"/);
  assert.doesNotMatch(pythonSource, /^\s*BOTTOM_BORDER\s*=|signature_rule_row/m);
  assert.match(pythonSource, /Font\(name="Arial", size=10, bold=True\)/);
  assert.match(pythonSource, /Alignment\(horizontal="center", vertical="center", wrap_text=True\)/);
  assert.match(pythonSource, /merge_cells\("A5:\{0\}5"\.format\(last_column_letter\)\)/);
  assert.match(pythonSource, /merge_cells\("A6:\{0\}6"\.format\(last_column_letter\)\)/);
  assert.match(pythonSource, /paperSize = "14"/);
  assert.match(pythonSource, /showGridLines = True/);
  assert.match(pythonSource, /fitToWidth = 1/);
  assert.match(pythonSource, /fitToHeight = 0/);
  assert.match(pythonSource, /SAGA-ISO-EXPORT-v1/);
  assert.match(endpoint, /requireRole\("TEACHER"\)/);
  assert.match(endpoint, /teacherId: teacher\.id, schoolId: teacher\.schoolId/);
  assert.match(endpoint, /calculateGradeBreakdown\(subject\.categories\.map/, "the ISO endpoint uses the shared grade engine");
  assert.match(endpoint, /equivalentFromBands\(totalPercent, subject\.gradeBands\)/, "the ISO final-grade equivalency uses the rounded total");
  assert.match(endpoint, /createHmac\("sha256", secret\)/);
  assert.match(endpoint, /function normalizeSignatureName\(/);
  assert.match(endpoint, /submittedBy: normalizeSignatureName\(teacher\.fullName\)/);
  assert.match(endpoint, /function readHeaderConfig\(teacher: any\)/);
  assert.match(endpoint, /normalizeSignatureName\(teacher\.notedByName\)/);
  assert.match(endpoint, /teacher\.positionTitle/);
  assert.match(endpoint, /teacher\.notedByPosition/);
  assert.match(endpoint, /const configuredHeader = readHeaderConfig\(teacher\)/);
  assert.doesNotMatch(endpoint, /signatories:|parsed\.data\.notedByName|parsed\.data\.teacherPosition/);
  assert.match(profileRoute, /notedByName: z\.string\(\)\.trim\(\)\.min\(1\)/);
  assert.match(profileRoute, /notedByPosition: z\.string\(\)\.trim\(\)\.min\(1\)/);
  assert.match(profileRoute, /notedByName: parsed\.data\.notedByName/);
  assert.match(profileRoute, /notedByPosition: parsed\.data\.notedByPosition/);
  assert.doesNotMatch(profileRoute, /tx\.school\.update\([\s\S]*notedByName/);
  assert.match(prismaSchema, /model User \{[\s\S]*?notedByName\s+String\?[\s\S]*?notedByPosition\s+String\?/);
  assert.doesNotMatch(prismaSchema.slice(prismaSchema.indexOf("model School"), prismaSchema.indexOf("model TenantPayment")), /notedByName|notedByPosition|deanName/);
  assert.match(signatoryMigration, /UPDATE "User" AS teacher[\s\S]*teacher\."schoolId" = school\."id"[\s\S]*teacher\."role" = 'TEACHER'/);
  assert.doesNotMatch(signatoryMigration, /ALTER TABLE "School"\s+DROP COLUMN/i, "retain legacy columns until the new production version has replaced the currently serving app");
  assert.doesNotMatch(endpoint, /normalizeSignatureName\([^)]*,\s*"ENGR\."\)/, "profile titles must not be forced");
  assert.match(endpoint, /function resolveClassId\(/);
  assert.match(endpoint, /classId: resolveClassId\(subject\)/);
  assert.doesNotMatch(endpoint, /resolveSectionName|hasUnenteredMajorCategories|sectionName:/);
  assert.doesNotMatch(endpoint, /Number\(\(contribution \/ 100\)\.toFixed\(6\)\)|effectiveTotalPercent/);
  assert.match(endpoint, /header: configuredHeader\.header/);
  assert.doesNotMatch(endpoint, /teacherName: configuredHeader\.header|notedByName: configuredHeader\.header/);
  assert.match(source, /function ensureSignatoriesConfigured\(\)/);
  assert.match(source, /const unsavedChanges =/);
  assert.match(source, /Save your Profile Information changes before exporting/);
  assert.match(source, /if \(!detail \|\| !ensureSignatoriesConfigured\(\)\) return;/, "score exports require a loaded class before the save gate");
  assert.match(source, /!ensureSignatoriesConfigured\(\) \|\| !ensureGenericHeaderConfigured\(\)/);
  assert.match(source, /!ensureSignatoriesConfigured\(\) \|\| !ensureIsoHeaderConfigured\(\)/);
  assert.match(source, /className="signature-space"/);
  assert.match(source, /className="signature-position"/);
  assert.match(source, /useState\(user\.notedByName \|\| ""\)/);
  assert.match(source, /useState\(user\.positionTitle \|\| ""\)/);
  assert.match(source, /useState\(user\.notedByPosition \|\| ""\)/);
  assert.doesNotMatch(source, /school\.notedByName|school\.notedByPosition/);
  assert.doesNotMatch(source, /print-signatures u \{[^}]*border-bottom/s);
  assert.match(endpoint, /process\.env\.VERCEL_PROJECT_PRODUCTION_URL/, "production calls use the stable project domain");
  assert.match(endpoint, /process\.env\.VERCEL_ENV === "production"/, "the routing choice distinguishes production from previews");
  assert.match(endpoint, /productionHost \|\| deploymentHost/, "production prefers the stable production host");
  assert.match(endpoint, /deploymentHost \|\| productionHost/, "previews prefer their own deployment host");
  assert.match(endpoint, /ISO_EXPORT_FUNCTION_URL/, "an explicit internal function URL can override automatic routing");
});

test("ISO signature names preserve saved profile titles without adding a forced prefix", () => {
  const route = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts", "utf8");
  const start = route.indexOf("function normalizeSignatureName(");
  const end = route.indexOf("\nfunction readHeaderConfig(", start);
  assert.ok(start >= 0 && end > start, "profile formatters are present");
  const compiled = ts.transpileModule(route.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {};
  vm.runInNewContext(compiled + "\nthis.normalizeSignatureName = normalizeSignatureName; this.resolveClassId = resolveClassId;", context);

  assert.equal(context.normalizeSignatureName("  dr. Firstname  M. Lastname  "), "DR. FIRSTNAME M. LASTNAME");
  assert.equal(context.normalizeSignatureName("Prof. Dean Example"), "PROF. DEAN EXAMPLE");
  assert.equal(context.normalizeSignatureName("ARCH. Sample Name"), "ARCH. SAMPLE NAME");
  assert.equal(context.normalizeSignatureName("Firstname M. Lastname"), "FIRSTNAME M. LASTNAME");
  assert.equal(context.normalizeSignatureName(""), "");

  assert.equal(context.resolveClassId({ classId: "BSECE 4", courseYear: "BSECE 3" }), "BSECE 4");
  assert.equal(context.resolveClassId({ classId: null, courseYear: "BSECE 4", sectionName: "Section A" }), "");
  assert.equal(context.resolveClassId({ classId: undefined, courseYear: "BSECE 4" }), "");
  assert.equal(context.resolveClassId({ classId: "   ", courseYear: "BSECE 4" }), "");
  assert.equal(context.resolveClassId({ classId: "migration_2026_ece-16", courseYear: "BSECE 4" }), "");
});
test("Attendance component calculates its own session percentage and weighted contribution", () => {
  const start = source.indexOf("function categoryDescendantIds(");
  const end = source.indexOf("\nfunction downloadGradeSheetXlsx(", start);
  assert.ok(start > 0 && end > start, "attendance component calculation helpers are present");
  const compiled = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {
    Set, Number, Math, Map,
    categoryPath: category => category.name,
    calculateGradeBreakdown: () => ({
      items: [
        { categoryId: "sessions", earnedCourse: 10 },
        { categoryId: "other-attendance", earnedCourse: 10 }
      ],
      domains: [
        { categoryId: "attendance", rawEquivalentPercent: 50, parentWeightedScore: 10 },
        { categoryId: "other-attendance", rawEquivalentPercent: 100, parentWeightedScore: 10 }
      ]
    }),
    calculateCategoryPercent: ({ assessments }) => {
      const counted = assessments.filter(item => item.scores[0]?.remark !== "EXCUSED" && (item.scores[0]?.remark || item.scores[0]?.points != null));
      if (!counted.length) return null;
      const earned = counted.filter(item => ["PRESENT", "LATE"].includes(item.scores[0].remark) || (item.scores[0].points ?? 0) > 0);
      return Number((earned.length / counted.length * 100).toFixed(2));
    }
  };
  vm.runInNewContext(compiled + "\nthis.attendancePercent = gradeSheetAttendancePercent; this.componentContribution = gradeSheetComponentContribution;", context);
  const detail = {
    categories: [
      { id: "attendance", parentId: null, name: "Attendance", weight: 20, conversionBase: 100 },
      { id: "sessions", parentId: "attendance", name: "Sessions", weight: 20, conversionBase: 100 },
      { id: "other-attendance", parentId: null, name: "Attendance Lab", weight: 10, conversionBase: 100 }
    ],
    assessments: [
      { id: "present", categoryId: "sessions", title: "Attendance · Present day", maxScore: 1, weight: null },
      { id: "absent", categoryId: "sessions", title: "Attendance · Absent day", maxScore: 1, weight: null },
      { id: "excused", categoryId: "sessions", title: "Attendance · Excused day", maxScore: 1, weight: null },
      { id: "other", categoryId: "other-attendance", title: "Attendance · Other class", maxScore: 1, weight: null }
    ]
  };
  const enrollment = { scores: [
    { assessmentId: "present", points: null, remark: "PRESENT" },
    { assessmentId: "absent", points: null, remark: "ABSENT" },
    { assessmentId: "excused", points: null, remark: "EXCUSED" },
    { assessmentId: "other", points: null, remark: "PRESENT" }
  ] };
  const component = { name: "Attendance", percentage: 20 };
  assert.equal(context.attendancePercent(detail, enrollment, "attendance"), 50, "only sessions within the selected Attendance category are included");
  assert.equal(context.componentContribution(detail, enrollment, component), 10, "the shared grade engine supplies the configured root contribution");
});

test("FCU final-grade export calculates Attendance as a weighted component", async () => {
  const components = [{ name: "Attendance", percentage: 20 }];
  const categories = [{ id: "ATT", parentId: null, name: "Attendance", weight: 20 }];
  const files = await generate(categories, [{
    ...student("Attendance Student", {}, 80),
    attendancePercent: { ATT: 75 }
  }], components);
  const sheet = files["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /<c r="C15"[^>]*>.*?ATTENDANCE · TOTAL RAW/s);
  assert.match(sheet, /<c r="D15"[^>]*>.*?EQUIVALENT \(20%\)/s);
  assert.match(sheet, /<c r="C17"[^>]*><v>75<\/v>/, "attendance Total Raw is displayed");
  assert.match(sheet, /<c r="D17"[^>]*><v>15<\/v>/, "attendance Equivalent is weighted by 20%");
});

test("FCU final-grade export supports a variable number of components", async () => {
  const components = [
    { name: "QUIZZES", percentage: 30 },
    { name: "LABORATORY", percentage: 50 },
    { name: "PROJECT", percentage: 20 },
    { name: "ORAL", percentage: 0 }
  ];
  const cats = components.map(item => ({ id: item.name, name: item.name, weight: item.percentage }));
  const files = await generate(cats, [student("Student Name", { QUIZZES: 100, LABORATORY: 80, PROJECT: 90, ORAL: 75 }, 85.5)], components);
  const sheet = files["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /<mergeCell ref="A1:M9"/);
  assert.match(sheet, /<c r="C15"[^>]*>.*?QUIZZES · TOTAL RAW/s);
  assert.match(sheet, /<c r="D15"[^>]*>.*?EQUIVALENT \(30%\)/s);
  assert.match(sheet, /<c r="E15"[^>]*>.*?LABORATORY · TOTAL RAW/s);
  assert.match(sheet, /<c r="F15"[^>]*>.*?EQUIVALENT \(50%\)/s);
  assert.match(sheet, /<c r="G15"[^>]*>.*?PROJECT · TOTAL RAW/s);
  assert.match(sheet, /<c r="H15"[^>]*>.*?EQUIVALENT \(20%\)/s);
  assert.match(sheet, /<c r="I15"[^>]*>.*?ORAL · TOTAL RAW/s);
  assert.match(sheet, /<c r="J15"[^>]*>.*?EQUIVALENT \(0%\)/s);
  assert.match(sheet, /<c r="K15"[^>]*>.*?TOTAL GRADE/s);
  assert.match(sheet, /<c r="L15"[^>]*>.*?FINAL GRADE/s);
  assert.match(sheet, /<c r="M15"[^>]*>.*?REMARKS/s);
});

test("Record Scores Excel export mirrors the full grouped scorebook and saved signature profiles", () => {
  const start = source.indexOf("function gradeSheetAttendancePercent(");
  const end = source.indexOf("async function downloadFcuGradeXlsx(", start);
  assert.ok(start > 0 && end > start, "generic grading-sheet exporter is present");
  const compiledGeneric = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  let saved;
  const context = {
    Uint8Array, Number, String, Math, Blob, TextEncoder,
    displayStudentName: enrollment => enrollment?.displayName || enrollment?.studentName || "",
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
    window: { setTimeout() {} },
    setTimeout() {},
    zipStored: files => { saved = files; return Uint8Array.from([80, 75]); },
    excelColumn: columns,
    sortWorksheetRowCells: value => value,
    xmlEscape: escape,
    categoryPath: category => category.name,
    formatSchedule: raw => { try { return JSON.parse(raw).map(row => `${row.label || "Class"} · ${row.day}, ${row.startTime}–${row.endTime}`).join(" / "); } catch { return raw || ""; } },
    effectiveCategoryWeight: (category, categories) => {
      let root = category;
      const visited = new Set([category.id]);
      while (root.parentId) {
        if (visited.has(root.parentId)) return 0;
        visited.add(root.parentId);
        const parent = categories.find(item => item.id === root.parentId);
        if (!parent) return 0;
        root = parent;
      }
      return category.weight;
    },
    attendanceDays: assessments => assessments,
    consecutiveLateAbsences: () => new Set()
  };
  const gradeSource = fs.readFileSync("src/lib/grades.ts", "utf8")
    .replace('import { attendanceDays, consecutiveLateAbsences } from "./attendance";', "")
    .replace(/^export\s+/gm, "");
  const compiledGrades = ts.transpileModule(gradeSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  vm.runInNewContext(compiledGrades + "\nthis.calculateGradeBreakdown = calculateGradeBreakdown;", context);
  vm.runInNewContext(compiledGeneric + "\nthis.generateGeneric = downloadGradeSheetXlsx;", context);
  const detail = {
    code: "ECE 16", title: "Design Project", classId: "BSECE-4A",
    term: "1st Semester", academicYear: "2026-2027", schedule: JSON.stringify([{ label: "Lecture", day: "Monday", startTime: "04:00 PM", endTime: "05:30 PM" }]),
    categories: [{ id: "QUIZ", name: "Quizzes", weight: 30 }, { id: "EXAM", name: "Major Exam", weight: 50 }, { id: "ATT", name: "Attendance", weight: 20 }],
    assessments: [
      { id: "Q1", categoryId: "QUIZ", title: "Quiz 1", maxScore: 10 },
      { id: "M1", categoryId: "EXAM", title: "Midterm", maxScore: 50, dueDate: null, weight: null },
      { id: "A1", categoryId: "ATT", title: "Attendance · 2026-11-02", maxScore: 1, dueDate: "2026-11-02", weight: null },
      { id: "A2", categoryId: "ATT", title: "Attendance · 2026-11-03", maxScore: 1, dueDate: "2026-11-03", weight: null },
      { id: "A3", categoryId: "ATT", title: "Attendance · 2026-11-04", maxScore: 1, dueDate: "2026-11-04", weight: null }
    ],
    enrollments: [
      { studentName: "Ana Reyes", scores: [{ assessmentId: "Q1", points: 8, remark: null }, { assessmentId: "M1", points: 42, remark: null }, { assessmentId: "A1", points: null, remark: "PRESENT" }, { assessmentId: "A2", points: null, remark: "ABSENT" }, { assessmentId: "A3", points: null, remark: "EXCUSED" }], finalPercent: 90, finalGradeOverride: null, remarks: null },
      { studentName: "Ben Cruz", scores: [{ assessmentId: "Q1", points: null, remark: "EXCUSED" }, { assessmentId: "M1", points: 35, remark: null }, { assessmentId: "A1", points: null, remark: "PRESENT" }, { assessmentId: "A2", points: null, remark: "PRESENT" }, { assessmentId: "A3", points: null, remark: "PRESENT" }], finalPercent: 80, finalGradeOverride: "2.00", remarks: "PASSED" }
    ],
    gradeBands: [{ minPercent: 75, finalGrade: "2.25", remarks: "PASSED" }]
  };
  context.generateGeneric("record-scores.xlsx", "Record Scores", detail, "Example University", "123 College Road", "COLLEGE OF ENGINEERING", "Teacher One", "Instructor", "Dean Two", "Dean", [{ name: "Quizzes", percentage: 30 }, { name: "Major Exam", percentage: 50 }]);
  const files = Object.fromEntries(saved.map(file => [file.name, file.content]));
  const sheet = files["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /Example University/);
  assert.match(sheet, /123 College Road/);
  assert.doesNotMatch(sheet, /School Address:/);
  assert.match(sheet, /COLLEGE OF ENGINEERING/);
  assert.doesNotMatch(sheet, /RECORD SCORES|RECORD SCORED/);
  assert.match(sheet, /Course Number:/);
  assert.match(sheet, /ECE 16/);
  assert.match(sheet, /Descriptive Title:/);
  assert.match(sheet, /Design Project/);
  assert.match(sheet, /Class ID:/);
  assert.match(sheet, /BSECE-4A/);
  assert.match(sheet, /Semester:/);
  assert.match(sheet, /1st Semester/);
  assert.match(sheet, /Academic Year:/);
  assert.match(sheet, /2026-2027/);
  assert.match(sheet, /Schedule:/);
  assert.match(sheet, /Lecture · Monday, 04:00 PM–05:30 PM/);
  assert.doesNotMatch(sheet, /Teacher: Teacher One|Dean: Dean Two/);
  assert.match(sheet, /Display Components:/);
  assert.match(sheet, /Quizzes 30\.00% · Major Exam 50\.00%/);
  assert.match(sheet, /NO\./);
  assert.match(sheet, /NAME OF STUDENTS/);
  assert.match(sheet, /QUIZZES/);
  assert.match(sheet, /MAJOR EXAM/);
  assert.match(sheet, /Quiz 1/);
  assert.match(sheet, /MAX: 10/);
  assert.match(sheet, /EQUIVALENT/);
  assert.match(sheet, /\(\%\)/);
  assert.doesNotMatch(sheet, /Lecture \/ Quizzes|Quizzes · Quiz 1|Item wt|Course wt|Student Number|2023-0001/);
  assert.match(sheet, /<mergeCell ref="D14:F15"\/>/, "Quiz header spans its assessment, Total Raw, and Equivalent columns");
  assert.match(sheet, /<mergeCell ref="G14:I15"\/>/, "Exam header spans its assessment, Total Raw, and Equivalent columns");
  assert.match(sheet, /<c r="A18"[^>]*><v>1<\/v><\/c>/);
  assert.match(sheet, /<c r="B18"[^>]*>.*?Ana Reyes/s);
  assert.match(sheet, /<c r="A19"[^>]*><v>2<\/v><\/c>/);
  assert.match(sheet, /<c r="D18"[^>]*>.*?8 \/ 10/s);
  assert.match(sheet, /<c r="E18"[^>]*>.*?90\.00%/s, "Quiz Total Raw displays its converted raw percentage");
  assert.match(sheet, /<c r="F18"[^>]*>.*?27\.00%/s, "Quiz Equivalent applies its 30% allocation");
  assert.match(sheet, /<c r="G18"[^>]*>.*?42 \/ 50/s);
  assert.match(sheet, /<c r="H18"[^>]*>.*?92\.00%/s, "Exam Total Raw displays its converted raw percentage");
  assert.match(sheet, /<c r="I18"[^>]*>.*?46\.00%/s, "Exam Equivalent applies its 50% allocation");
  assert.match(sheet, /<c r="J18"[^>]*>.*?90\.0%/s);
  assert.match(sheet, /<c r="K18"[^>]*>.*?2\.00/s);
  assert.match(sheet, /<c r="L18"[^>]*>.*?PASSED/s);
  assert.match(sheet, /TEACHER ONE/);
  assert.match(sheet, /DEAN TWO/);
  assert.match(sheet, /<c r="A21"[^>]*>.*?Submitted by:/s);
  assert.match(sheet, /<c r="F21"[^>]*>.*?Noted:/s);
  for (let rowNumber = 21; rowNumber <= 26; rowNumber++) {
    assert.ok(sheet.includes('<mergeCell ref="A' + rowNumber + ':F' + rowNumber + '"/>'));
    assert.ok(sheet.includes('<mergeCell ref="G' + rowNumber + ':L' + rowNumber + '"/>'));
  }
  for (const cell of ["A25", "G25", "A26", "G26"]) {
    assert.match(sheet, new RegExp('<c r="' + cell + '" s="17"'));
  }
  assert.match(sheet, /<c r="A25"[^>]*>.*?TEACHER ONE/s);
  assert.match(sheet, /<c r="G25"[^>]*>.*?DEAN TWO/s);
  assert.match(sheet, /<c r="A26"[^>]*>.*?Instructor/s);
  assert.match(sheet, /<c r="G26"[^>]*>.*?Dean/s);
  assert.doesNotMatch(sheet, /SIGNATURE OVER PRINTED NAME \/ DATE/);
  assert.doesNotMatch(sheet, /Teacher&apos;s Signature over Printed Name|Dean&apos;s Signature over Printed Name/);
  assert.match(sheet, /orientation="landscape" fitToWidth="1"/);
  assert.match(sheet, /<pane ySplit="17" topLeftCell="A18"/);
  assert.match(source, /@page \{ size: 8\.5in 13in/);
  assert.doesNotMatch(sheet, /Class Summary|Certification/);
  assert.ok(files["xl/styles.xml"]);
});


test("Record Scores export dynamically merges institutional, metadata, category, summary, and signature headers", () => {
  const start = source.indexOf("function gradeSheetAttendancePercent(");
  const end = source.indexOf("async function downloadFcuGradeXlsx(", start);
  assert.ok(start > 0 && end > start, "generic grading-sheet exporter is present");
  const compiledGeneric = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  let saved;
  const context = {
    Uint8Array, Number, String, Math, Set, Blob, TextEncoder,
    displayStudentName: enrollment => enrollment?.displayName || enrollment?.studentName || "",
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
    window: { setTimeout() {} },
    setTimeout() {},
    zipStored: files => { saved = files; return Uint8Array.from([80, 75]); },
    excelColumn: columns,
    sortWorksheetRowCells: value => value,
    xmlEscape: escape,
    categoryPath: category => category.name,
    formatSchedule: raw => raw || "",
    attendanceDays: assessments => assessments,
    consecutiveLateAbsences: () => new Set()
  };
  vm.runInNewContext(compiledGeneric + "\nthis.generateGeneric = downloadGradeSheetXlsx;", context);

  const categories = [
    { id: "LECTURE", parentId: null, name: "Lecture", sortOrder: 0, weight: 60 },
    { id: "MAJOR", parentId: "LECTURE", name: "Major Examinations", sortOrder: 0, weight: 40 },
    { id: "SEE", parentId: "LECTURE", name: "Self-Evaluation Exercises", sortOrder: 1, weight: 30 },
    { id: "QUIZ", parentId: "LECTURE", name: "Quizzes/Assignments", sortOrder: 2, weight: 30 },
    { id: "LABORATORY", parentId: null, name: "Laboratory", sortOrder: 1, weight: 40 },
    { id: "LAB_ACT", parentId: "LABORATORY", name: "Laboratory Activities", sortOrder: 0, weight: 100 }
  ];
  const assessmentGroups = [
    ["MAJOR", ["Midterm Examination", "Final Examination", "Comprehensive Examination"]],
    ["SEE", ["SEE 1", "SEE 2", "SEE 3"]],
    ["QUIZ", ["Quiz 1", "Quiz 2", "Assignment 1"]],
    ["LAB_ACT", ["Laboratory Exercise 1", "Laboratory Exercise 2", "Laboratory Practical"]]
  ];
  const assessments = assessmentGroups.flatMap(([categoryId, names]) =>
    names.map((name, index) => ({
      id: categoryId + "_" + index, categoryId, title: categoryId + " · " + name,
      maxScore: 50, dueDate: null, weight: null
    }))
  );
  const detail = {
    code: "ECE 16", title: "Design Project", classId: "BSECE-4A",
    term: "1st Semester", academicYear: "2026-2027", courseYear: "BSECE 4",
    schedule: "MWF 1:00–2:00 PM", categories, assessments, enrollments: [], gradeBands: []
  };
  context.generateGeneric(
    "record-scores.xlsx", "Record Scores", detail,
    "FILAMER CHRISTIAN UNIVERSITY, INC.",
    "Roxas Avenue, Roxas City, Capiz, Philippines",
    "COLLEGE OF ENGINEERING", "Teacher Example", "Instructor", "Dean Example", "Dean",
    [{ name: "EXAM", percentage: 50 }, { name: "ACT", percentage: 40 }, { name: "ARP", percentage: 10 }],
    assessments
  );
  const files = Object.fromEntries(saved.map(file => [file.name, file.content]));
  const sheet = files["xl/worksheets/sheet1.xml"];
  const styles = files["xl/styles.xml"];

  for (const row of [1, 2, 3]) assert.match(sheet, new RegExp('<mergeCell ref="A' + row + ':AD' + row + '"/>'));
  assert.match(sheet, /FILAMER CHRISTIAN UNIVERSITY, INC\./);
  assert.match(sheet, /Roxas Avenue, Roxas City, Capiz, Philippines/);
  assert.match(sheet, /COLLEGE OF ENGINEERING/);
  assert.match(sheet, /<mergeCell ref="A5:B5"\/>/);
  assert.match(sheet, /<mergeCell ref="C5:F5"\/>/);
  assert.match(sheet, /<mergeCell ref="G5:H5"\/>/);
  assert.match(sheet, /<mergeCell ref="I5:[A-Z]+5"\/>/);
  assert.match(sheet, /<mergeCell ref="A6:B6"\/>/);
  assert.match(sheet, /<mergeCell ref="C6:F6"\/>/);
  assert.match(sheet, /<mergeCell ref="G6:H6"\/>/);
  assert.match(sheet, /<mergeCell ref="I6:[A-Z]+6"\/>/);
  assert.match(sheet, /<mergeCell ref="A8:B8"\/>/);
  assert.match(sheet, /<mergeCell ref="C8:[A-Z]+8"\/>/);
  assert.match(sheet, /<mergeCell ref="A9:B9"\/>/);
  assert.match(sheet, /<mergeCell ref="C9:[A-Z]+9"\/>/);

  for (const row of [1, 2, 3]) {
    assert.match(sheet, new RegExp('<mergeCell ref="A' + row + ':[A-Z]+' + row + '"\\/>'), "institutional header spans the expanded worksheet");
  }
  assert.match(sheet, /<mergeCell ref="I5:[A-Z]+5"\/>/);
  assert.match(sheet, /<mergeCell ref="I6:[A-Z]+6"\/>/);
  assert.match(sheet, /<mergeCell ref="C8:[A-Z]+8"\/>/);
  assert.match(sheet, /<mergeCell ref="C9:[A-Z]+9"\/>/);
  assert.match(sheet, /<mergeCell ref="D14:[A-Z]+14"\/>/, "the parent category header remains grouped");
  assert.match(sheet, /<mergeCell ref="[A-Z]+14:[A-Z]+14"\/>/, "child category headers remain grouped");
  assert.match(sheet, /<mergeCell ref="[A-Z]+15:[A-Z]+15"\/>/, "assessment headers remain grouped");
  assert.match(sheet, /<c r="D16"[^>]*>.*?Midterm Examination/s);
  assert.match(sheet, /<c r="D17"[^>]*>.*?MAX: 50/s);
  assert.match(sheet, /TOTAL RAW/);
  assert.match(sheet, /EQUIVALENT/);
  assert.match(sheet, /TOTAL GRADE \(%\)/);
  assert.match(sheet, /FINAL GRADE/);
  assert.match(sheet, /REMARKS/);
  const verticalHeaderMerges = sheet.match(/<mergeCell ref="[A-Z]+14:[A-Z]+17"\/>/g) ?? [];
  assert.ok(verticalHeaderMerges.length >= 3, "summary and final-grade columns remain vertically grouped");
  for (let rowNumber = 19; rowNumber <= 24; rowNumber++) {
    assert.match(sheet, new RegExp('<mergeCell ref="A' + rowNumber + ':[A-Z]+' + rowNumber + '"\\/>'));
    assert.match(sheet, new RegExp('<mergeCell ref="[A-Z]+' + rowNumber + ':[A-Z]+' + rowNumber + '"\\/>'));
  }
  for (const rowNumber of [20, 21, 22]) {
    const rowXml = sheet.match(new RegExp('<row r="' + rowNumber + '".*?<\\/row>'))?.[0] ?? "";
    assert.ok(rowXml, 'signature spacer row ' + rowNumber + ' exists');
    assert.doesNotMatch(rowXml, /<t[^>]*>[^<]+<\/t>/, 'signature spacer row ' + rowNumber + ' is blank');
  }
  for (const cell of ["A23", "P23", "A24", "P24"]) {
    assert.match(sheet, new RegExp('<c r="' + cell + '" s="17"'));
  }
  assert.match(sheet, /<c r="A23"[^>]*>.*?TEACHER EXAMPLE/s);
  assert.match(sheet, /<c r="P23"[^>]*>.*?DEAN EXAMPLE/s);
  assert.match(sheet, /<c r="A24"[^>]*>.*?Instructor/s);
  assert.match(sheet, /<c r="P24"[^>]*>.*?Dean/s);
  assert.match(styles, /<cellXfs count="18">/);
  assert.match(sheet, /Submitted by:/);
  assert.match(sheet, /Noted:/);
  assert.match(sheet, /TEACHER EXAMPLE/);
  assert.match(sheet, /DEAN EXAMPLE/);
  assert.match(sheet, /Instructor/);
  assert.match(sheet, /Dean/);
  assert.match(sheet, /<pane ySplit="17" topLeftCell="A18"/);
  assert.match(sheet, /<c r="A1" s="11"/);
  assert.match(sheet, /<c r="A2" s="12"/);
  assert.match(sheet, /<c r="A3" s="3"/);
  assert.match(styles, /<fonts count="8">/);
  assert.match(styles, /<b\/><sz val="12"\/>/);
  assert.match(styles, /<i\/><sz val="9"\/>/);
  assert.match(styles, /<b\/><sz val="10"\/>/);
  assert.match(sheet, /<row r="4"[^>]*><c r="A4" s="0"/);
  assert.match(sheet, /<row r="13"[^>]*><c r="A13" s="0"/);
});

test("generic grading sheet supports a class with no assessment items without invalid Excel column ranges", () => {
  const start = source.indexOf("function gradeSheetAttendancePercent(");
  const end = source.indexOf("async function downloadFcuGradeXlsx(", start);
  const compiledGeneric = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  let saved;
  const context = {
    Uint8Array, Number, String, Math, Blob, TextEncoder,
    displayStudentName: enrollment => enrollment?.displayName || enrollment?.studentName || "",
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
    window: { setTimeout() {} },
    setTimeout() {},
    zipStored: files => { saved = files; return Uint8Array.from([80, 75]); },
    excelColumn: columns, sortWorksheetRowCells: value => value, xmlEscape: escape, categoryPath: category => category.name,
    formatSchedule: raw => { try { return JSON.parse(raw).map(row => `${row.label || "Class"} · ${row.day}, ${row.startTime}–${row.endTime}`).join(" / "); } catch { return raw || ""; } }
  };
  vm.runInNewContext(compiledGeneric + "\nthis.generateGeneric = downloadGradeSheetXlsx;", context);
  const detail = { code:"X",title:"No Assessments",classId:"A",term:"1st",academicYear:"2026",categories:[],assessments:[],enrollments:[],gradeBands:[] };
  context.generateGeneric("empty.xlsx","Grading Sheet",detail,"School","Address","DEPARTMENT OF ENGINEERING","Teacher","Instructor","Dean","Dean");
  const sheet = saved.find(file => file.name === "xl/worksheets/sheet1.xml").content;
  assert.match(sheet, /<col min="2" max="2"/);
  assert.match(sheet, /orientation="landscape"/);
});

test("category ordering is hierarchical, persistent, and exposed from Assessment Items", () => {
  const orderStart = source.indexOf("function orderedCategoryTree(");
  const orderEnd = source.indexOf("function categoryPath(", orderStart);
  assert.ok(orderStart > 0 && orderEnd > orderStart, "category ordering helper is present");
  const orderedSource = ts.transpileModule(source.slice(orderStart, orderEnd), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {};
  vm.runInNewContext(orderedSource + "\nthis.orderCategories = orderedCategoryTree;", context);
  const categories = [
    { id: "sub-b", parentId: "root-a", sortOrder: 1 },
    { id: "root-b", parentId: null, sortOrder: 0 },
    { id: "sub-a", parentId: "root-a", sortOrder: 0 },
    { id: "root-a", parentId: null, sortOrder: 1 },
    { id: "root-a-leaf", parentId: "sub-a", sortOrder: 0 }
  ];
  assert.deepEqual(
    Array.from(context.orderCategories(categories), item => item.id),
    ["root-b", "root-a", "sub-a", "root-a-leaf", "sub-b"]
  );
  assert.match(source, /async function moveAssessmentCategory/);
  assert.match(source, /Category order in Record Scores/);
  assert.match(source, /onClick=\{\(\) => void moveAssessmentCategory/);
  assert.match(source, /Export Excel<\/button>/);
  const subjectRoute = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  assert.match(subjectRoute, /sortOrder: z\.number\(\)\.int\(\)\.min\(0\)\.max\(1000\)\.optional\(\)/);
  assert.match(subjectRoute, /sortOrder: category\.sortOrder \?\? existing\.sortOrder/);
});

test("PDF component values use each category's immediate-parent allocation", () => {
  const start = source.indexOf("function gradeSheetEnrollmentBreakdown(");
  const end = source.indexOf("\nfunction downloadGradeSheetXlsx(", start);
  assert.ok(start > 0 && end > start, "component breakdown, summary, and contribution helpers are present");
  const compiledContribution = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {
    Map, categoryPath: category => category.name,
    calculateGradeBreakdown: () => ({ items: [], domains: [] }),
    calculateCategoryHierarchySummaries: categories => categories.map(category => {
      const siblingTotal = categories.filter(item => item.parentId === category.parentId)
        .reduce((sum, item) => sum + item.weight, 0);
      return {
        categoryId: category.id,
        rawEquivalentPercent: 90,
        weightedEquivalent: category.parentId && siblingTotal > 0
          ? Number((90 * category.weight / siblingTotal).toFixed(2))
          : 90
      };
    })
  };
  vm.runInNewContext(compiledContribution + "\nthis.contribution = gradeSheetComponentContribution;", context);
  const detail = { categories: [
    { id: "lecture", parentId: null, name: "Lecture", weight: 60 },
    { id: "quiz", parentId: "lecture", name: "Quiz", weight: 42 },
    { id: "exam", parentId: "lecture", name: "Exam", weight: 18 }
  ], assessments: [] };
  assert.equal(context.contribution(detail, {}, { name: "Quiz", percentage: 42 }), 63);
  assert.equal(context.contribution(detail, {}, { name: "Exam", percentage: 18 }), 27);
  assert.match(source, /gradeSheetComponentSummary\(detail,enrollment,component\)/);
  const printHeader = source.slice(source.indexOf('<article className="print-grade-sheet'), source.indexOf('<div className="generic-print-course-details">'));
  assert.match(source, /<thead><tr><th aria-label="Sequence number"><\/th><th className="generic-print-student-name"[^>]*>NAME OF STUDENTS<\/th>/);
  assert.match(source, /<td>\{index\+1\}\.<\/td><td className="generic-print-student-name"[^>]*>\{displayStudentName\(enrollment\)\}<\/td>/);
  assert.ok(printHeader.includes('className="generic-print-header-layout"'));
  assert.ok(printHeader.includes('className="generic-print-logo-slot generic-print-school-logo"'));
  assert.ok(printHeader.includes('alt="Primary institutional seal — Filamer Christian University, Inc."'));
  assert.ok(printHeader.includes('className="generic-print-school-name">{user.school.name}'));
  assert.ok(printHeader.includes('className="generic-print-department">{departmentName.trim()}'));
  assert.ok(printHeader.includes('className="generic-print-address">{schoolAddress.trim()'));
  assert.ok(!printHeader.includes("user.school.departmentName"), "PDF reads the current department-name field state");
  assert.ok(printHeader.includes('<strong className="generic-print-title">COLLEGIATE GRADE SHEET</strong>'));
  assert.ok(printHeader.includes('className="generic-print-term-year">{detail.term.toLocaleUpperCase()} A.Y. {detail.academicYear}'));
  assert.ok(printHeader.includes('className="generic-print-header-blank"'));
  assert.ok(printHeader.includes('className="generic-print-logo-slot generic-print-department-logo"'));
  assert.ok(printHeader.includes('alt="College of Engineering / department logo"'));
  assert.equal(printHeader.split('alt="Primary institutional seal — Filamer Christian University, Inc."').length - 1, 1, "institutional seal appears once");
  assert.equal(printHeader.split('alt="College of Engineering / department logo"').length - 1, 1, "department logo appears once");
  const schoolNamePosition = printHeader.indexOf('className="generic-print-school-name"');
  const departmentPosition = printHeader.indexOf('className="generic-print-department"');
  const addressPosition = printHeader.indexOf('className="generic-print-address"');
  const blankPosition = printHeader.indexOf('className="generic-print-header-blank"');
  const titlePosition = printHeader.indexOf('className="generic-print-title"');
  const termPosition = printHeader.indexOf('className="generic-print-term-year"');
  assert.ok(schoolNamePosition < departmentPosition && departmentPosition < addressPosition && addressPosition < blankPosition && blankPosition < titlePosition && titlePosition < termPosition, "center header follows the required school, college, address, blank, title, term/year order");
  assert.ok(source.includes("grid-template-columns:58px minmax(0,max-content) 58px"));
  assert.ok(source.includes("grid-template-rows:auto auto auto 1.2em auto auto"));
  assert.ok(source.includes("justify-content:center; column-gap:10px; row-gap:2px; width:fit-content; max-width:100%; margin:0 auto; text-align:center"), "the logo and text columns form one compact centered header unit");
  assert.ok(source.includes("generic-print-school-logo { grid-column:1; grid-row:1 / span 6; justify-self:center"));
  assert.ok(source.includes("generic-print-department-logo { grid-column:3; grid-row:1 / span 6; justify-self:center"));
  assert.ok(source.includes("generic-print-logo-slot { display:flex; align-items:center; justify-content:center; align-self:stretch; min-width:58px; width:58px;"));
  assert.ok(source.includes("generic-print-department { grid-column:2; grid-row:2"));
  assert.ok(source.includes("generic-print-address { grid-column:2; grid-row:3"));
  assert.ok(source.includes("generic-print-header-blank { grid-column:2; grid-row:4"));
  assert.ok(source.includes("generic-print-title { grid-column:2; grid-row:5"));
  assert.ok(source.includes("generic-print-term-year { grid-column:2; grid-row:6"));
  assert.ok(source.includes("generic-print-logo-placeholder"));
  assert.ok(source.includes('useEffect(() => { setSchoolAddress(user.school.address || ""); }, [user.school.address]);'));
  assert.ok(source.includes('useEffect(() => { setDepartmentName(user.school.departmentName || ""); }, [user.school.departmentName]);'));
  assert.ok(source.includes('function printFinalGradesPdf(format: "generic" | "iso" = "generic")'));
  assert.ok(source.includes("Your generic grading-sheet header is incomplete."));
  assert.ok(source.includes('setTab("profile");'));
  assert.ok(source.includes('printFinalGradesPdf("generic"); event.currentTarget.closest("details")'));
  assert.ok(source.includes('printFinalGradesPdf("iso"); event.currentTarget.closest("details")'));
  assert.match(source, /generic-print-address/);
  assert.match(source, /generic-print-department/);
  assert.match(source, /generic-print-title/);
  assert.match(source, /text-align:center/);
  assert.doesNotMatch(source, /generic-print-doc-control|generic-print-membership|grade-sheet-calculation-note|Institutional membership \/ accreditation/);
  assert.ok(source.includes("Save / Print Generic PDF"));
  assert.ok(source.includes("Save / Print ISO PDF"));
  assert.ok(printHeader.includes('<table className="iso-print-header-table" aria-label="ISO document control header">'));
  assert.ok(printHeader.includes('<td rowSpan={4} className="iso-print-seal-cell">'), "school seal spans all four ISO header rows");
  assert.ok(printHeader.includes('<td colSpan={3} className="iso-print-organization-cell">'), "institution name and address span columns 2–4");
  assert.ok(printHeader.includes("Form Name:"));
  assert.ok(printHeader.includes("Effectivity:"));
  assert.ok(printHeader.includes("Form No:"));
  assert.ok(printHeader.includes("Issuing Office:"));
  assert.ok(printHeader.includes("Revision No. {isoHeaderConfig.revisionNo}"));
  assert.ok(printHeader.includes('<div className="iso-print-page-cell"><span>Page No.</span><b>1</b></div>'));
  assert.ok(printHeader.includes("isoHeaderConfig.affiliationLine1"));
  assert.ok(printHeader.includes("isoHeaderConfig.affiliationLine2"));
  assert.ok(source.includes("border:1px solid black!important; border-collapse:collapse!important;"));
  assert.ok(source.includes('organizationAddress: "Roxas Avenue, Roxas City, Capiz, Philippines"'));
  assert.ok(source.includes('formNo: "FCU-EOMS-RO-006-F"'));
  assert.ok(source.includes('effectivity: "October 1, 2025"'));
  assert.ok(source.includes('issuingOffice: "REGISTRAR’S OFFICE"'));
  assert.ok(source.includes('isoStandard: "ISO 21001:2025"'));
  assert.ok(source.includes("function readIsoHeaderConfig("));
  assert.ok(source.includes("setIsoHeaderConfig(current => ({...current, affiliationLine1:event.target.value}))"));
  assert.ok(source.includes("isoHeaderConfig }"));
  const profileRoute = fs.readFileSync("src/app/api/profile/route.ts", "utf8");
  assert.match(profileRoute, /isoHeaderConfig: z\.object\(/);
  assert.match(profileRoute, /isoHeaderConfig: JSON\.stringify\(parsed\.data\.isoHeaderConfig\)/);
  const auth = fs.readFileSync("src/lib/auth.ts", "utf8");
  assert.match(auth, /isoHeaderConfig: true/);
  const schema = fs.readFileSync("prisma/schema.prisma", "utf8");
  assert.match(schema, /isoHeaderConfig\s+String\?/);
  const migration = fs.readFileSync("prisma/migrations/20261121000300_iso_document_header_config/migration.sql", "utf8");
  assert.match(migration, /ADD COLUMN "isoHeaderConfig" TEXT/);
  const courseDetails = source.slice(source.indexOf('<div className="generic-print-course-details">'), source.indexOf('<table className="print-grade-table generic-print-grade-table">'));
  assert.match(courseDetails, /generic-print-course-details-row-primary[\s\S]*?Course No\.[\s\S]*?detail\.code[\s\S]*?Descriptive Title[\s\S]*?detail\.title/);
  assert.match(courseDetails, /generic-print-course-details-row-secondary[\s\S]*?Class ID[\s\S]*?Semester[\s\S]*?Academic Year/);
  assert.doesNotMatch(courseDetails, /Course &amp; Year/);
  assert.match(source, /generic-print-course-details \{ display:flex; flex-direction:column/);
  assert.match(source, /generic-print-course-details-row>div \{ display:flex; align-items:baseline/);
  assert.match(source, /border:0/);
});

test("assessment item order is saved and applied consistently in Assessment Items and Record Scores", () => {
  assert.match(source, /async function moveAssessmentItem/);
  assert.match(source, /scorebookItems = useMemo\(\(\) => detail\?\.assessments\.filter\([\s\S]*?sort\(\(a,b\) => \(a\.sortOrder \?\? 0\) - \(b\.sortOrder \?\? 0\)\)/);
  assert.match(source, /sortOrder: item\.sortOrder \?\? 0/);
  assert.match(source, /items\.map\(\(item,itemIndex\)/);
  assert.match(source, /moveAssessmentItem\(category\.id,item\.id,-1\)/);
  const route = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  assert.match(route, /sortOrder: z\.number\(\)\.int\(\)\.min\(0\)\.max\(1000\)\.optional\(\)/);
  assert.match(route, /item\.sortOrder !== undefined && item\.sortOrder !== previous\.sortOrder/);
  assert.match(route, /sortOrder: item\.sortOrder \?\? existingById\.get\(item\.id\)!\.sortOrder/);
  const schema = fs.readFileSync("prisma/schema.prisma", "utf8");
  const modelStart = schema.indexOf("model Assessment {");
  const modelEnd = schema.indexOf("\nmodel Score", modelStart);
  assert.match(schema.slice(modelStart, modelEnd), /sortOrder\s+Int\s+@default\(0\)/);
  const migration = fs.readFileSync("prisma/migrations/20261121000200_add_assessment_sort_order/migration.sql", "utf8");
  assert.match(migration, /ROW_NUMBER\(\) OVER/);
  assert.match(migration, /PARTITION BY "subjectId", "categoryId"/);
  assert.match(migration, /ORDER BY "createdAt" ASC, "id" ASC/);
});


test("ISO header configuration is isolated per school and FCU receives its supplied preset", () => {
  const start = source.indexOf("type IsoHeaderConfig =");
  const end = source.indexOf("\ntype Detail =", start);
  assert.ok(start >= 0 && end > start, "ISO header defaults and parser are present");
  const compiled = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {};
  vm.runInNewContext(compiled + "\nthis.readIsoHeaderConfig = readIsoHeaderConfig;", context);
  const fcu = context.readIsoHeaderConfig("Filamer Christian University, Inc.", "filamer", null);
  assert.equal(fcu.formNo, "FCU-EOMS-RO-006-F");
  assert.equal(fcu.organizationAddress, "Roxas Avenue, Roxas City, Capiz, Philippines");
  assert.equal(fcu.issuingOffice, "REGISTRAR’S OFFICE");
  assert.equal(fcu.isoStandard, "ISO 21001:2025");
  const otherSchool = context.readIsoHeaderConfig("Another College", "another-college", null);
  assert.equal(otherSchool.formName, "");
  assert.equal(otherSchool.formNo, "");
  const savedOtherSchool = context.readIsoHeaderConfig("Another College", "another-college", JSON.stringify({
    ...otherSchool,
    formName: "INSTITUTIONAL RECORD SHEET",
    formNo: "AC-REG-001"
  }));
  assert.equal(savedOtherSchool.formName, "INSTITUTIONAL RECORD SHEET");
  assert.equal(savedOtherSchool.formNo, "AC-REG-001");
});

 
test("Final Grades Excel exports expose busy feedback and always reset the button state", () => {
  assert.match(source, /const \[gradeExcelExporting, setGradeExcelExporting\] = useState<"generic" \| "iso" \| null>\(null\)/);
  assert.match(source, /setGradeExcelExporting\("generic"\)/);
  assert.match(source, /setGradeExcelExporting\("iso"\)/);
  assert.ok((source.match(/setGradeExcelExporting\(null\)/g) || []).length >= 2);
  assert.match(source, /finally \{\s*setGradeExcelExporting\(null\);\s*\}/);
  assert.match(source, /Generating Excel file…/);
  assert.match(source, /Preparing download…/);
  assert.match(source, /disabled=\{gradeExcelExporting !== null\}/);
  assert.match(source, /aria-busy=\{gradeExcelExporting === "generic"\}/);
  assert.match(source, /aria-busy=\{gradeExcelExporting === "iso"\}/);
});

test("Final Grades exposes a universal ISO export format picker and includes nested category components", () => {
  assert.ok(source.includes("Download Generic Excel Sheet"));
  assert.ok(source.includes("Export / Save Generic Grading Sheet"));
  assert.ok(source.includes('aria-label="Generic grading sheet export formats"'));
  assert.ok(source.includes("ensureGenericHeaderConfigured()"));
  assert.ok(source.includes("Export / Save ISO Grading Sheet"));
  assert.ok(source.includes("Save / Print ISO PDF"));
  assert.ok(source.includes("Download ISO Excel Sheet"));
  assert.ok(source.includes("renderGenericGradeHeaderPng"));
  assert.ok(source.includes("renderIsoGradeHeaderPng"));
  assert.ok(source.includes("loadGradeHeaderLogo(schoolLogoPath)"));
  assert.ok(source.includes("function ensureIsoHeaderConfigured()"));
  assert.ok(source.includes("ISO grading-sheet export is unavailable until the ISO document header is completed."));
  assert.ok(source.includes("function exportIsoGradesExcel()"));
  assert.ok(source.includes("Add category or subcategory from Grading Setup"));
  assert.ok(source.includes("categoryPath(category, detail.categories)"));
  assert.ok(source.includes("calculateCategoryHierarchySummaries"), "nested component totals use the shared category hierarchy calculator");
});

test("Grade Setup displays allocated percentages and effective course weights", () => {
  const start = source.indexOf("function localCategoryWeight(");
  const end = source.indexOf("\nexport default function Portal", start);
  assert.ok(start > 0 && end > start, "category weight helpers are present");
  const compiledWeights = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {};
  vm.runInNewContext(compiledWeights + "\nthis.localCategoryWeight = localCategoryWeight; this.categoryWeightLabel = categoryWeightLabel; this.effectiveCategoryWeight = effectiveCategoryWeight;", context);
  const categories = [
    { id: "lecture", parentId: null, name: "Lecture", weight: 60, conversionBase: 50, sortOrder: 0 },
    { id: "major-exams", parentId: "lecture", name: "Major Examinations", weight: 50, conversionBase: 50, sortOrder: 0 },
    { id: "midterm", parentId: "major-exams", name: "Midterm", weight: 20, conversionBase: 50, sortOrder: 0 },
    { id: "finals", parentId: "major-exams", name: "Finals", weight: 30, conversionBase: 50, sortOrder: 1 },
    { id: "self", parentId: "lecture", name: "Self Evaluation", weight: 25, conversionBase: 50, sortOrder: 1 },
    { id: "quizzes", parentId: "lecture", name: "Quizzes", weight: 15, conversionBase: 50, sortOrder: 2 },
    { id: "attendance", parentId: "lecture", name: "Attendance", weight: 10, conversionBase: 50, sortOrder: 3 }
  ];
  assert.equal(context.localCategoryWeight(categories[0], categories), 60);
  assert.equal(context.localCategoryWeight(categories[1], categories), 50);
  assert.equal(context.localCategoryWeight(categories[2], categories), 20);
  assert.equal(context.localCategoryWeight(categories[3], categories), 30);
  assert.equal(context.categoryWeightLabel(categories[0], categories), "60.00% of course");
  assert.equal(context.categoryWeightLabel(categories[1], categories), "50.00% allocated within Lecture");
  assert.equal(context.categoryWeightLabel(categories[2], categories), "20.00% allocated within Major Examinations");
  assert.equal(context.categoryWeightLabel(categories[3], categories), "30.00% allocated within Major Examinations");
  assert.equal(context.effectiveCategoryWeight(categories[2], categories), 12);
  assert.equal(context.effectiveCategoryWeight(categories[3], categories), 18);
  assert.doesNotMatch(source, /className="grading-effective-weight"/, "the category editor does not show a redundant effective-weight column");
  assert.ok(source.includes("expected: expectedChildAllocation(parent?.id ?? null, detail.categories)"), "the allocation indicator uses the immediate parent's budget");
  assert.ok(source.includes("Current: {group.total.toFixed(2)}% / {group.expected.toFixed(2)}%"), "the allocation indicator displays the current allocation and parent budget");
  assert.match(source, /const weight = Number\(categoryWeight\);/, "new child inputs preserve the teacher-entered allocation");
  assert.ok(source.includes("allocation incomplete") && source.includes("✓ complete"), "the allocation indicator shows incomplete and complete states");
  assert.match(source, /percentage: Number\(localCategoryWeight\(category, categories\)\.toFixed\(2\)\)/);
  assert.ok(source.includes("localCategoryWeight(category, detail.categories).toFixed(2)"), "the grading setup displays the configured allocation");
  assert.ok(source.includes("Midterm 20% + Final 30%"), "the instructions demonstrate allocations totaling the parent budget");
  assert.doesNotMatch(source.slice(source.indexOf("Add category or subcategory from Grading Setup")), /effectiveCategoryWeight/);
});
test("parent allocation validation and migration preserve existing grade contributions", () => {
  const route = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  assert.doesNotMatch(route, /normalizeLegacyCategoryWeights/, "API reads and saves configured allocations without silent normalization");
  assert.ok(route.includes('Children of ${parent?.name ?? "Parent"} total ${total.toFixed(2)}%, but must equal the parent\'s configured allocation of ${expected}%.'));
  assert.ok(route.includes('Top-level course groups total ${total.toFixed(2)}%, but must equal 100%.'));
  const migration = fs.readFileSync("prisma/migrations/20261204000400_parent_budget_grade_allocations/migration.sql", "utf8");
  assert.match(migration, /WITH RECURSIVE/);
  assert.match(migration, /parent_budget_weights\.new_weight/);
  assert.match(migration, /category\.weight::numeric/);
  assert.doesNotMatch(migration, /SET\s+"?conversionBase/i, "existing equivalent bases are not migrated");
});

test("Edit Components category picker includes parents and every eligible nested descendant", () => {
  const start = source.indexOf("function categoryHasGradingAssessments(");
  const end = source.indexOf("\nfunction rootCategory", start);
  assert.ok(start > 0 && end > start, "recursive category assessment helper is present");
  const compiled = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const context = {};
  vm.runInNewContext(compiled + "\nthis.hasGradingAssessments = categoryHasGradingAssessments;", context);

  const categories = [
    { id: "lecture", parentId: null, name: "Lecture", weight: 60, conversionBase: 50, sortOrder: 0 },
    { id: "major-exams", parentId: "lecture", name: "Major Examinations", weight: 30, conversionBase: 50, sortOrder: 0 },
    { id: "midterm", parentId: "major-exams", name: "Midterm", weight: 12, conversionBase: 50, sortOrder: 0 },
    { id: "finals", parentId: "major-exams", name: "Finals", weight: 18, conversionBase: 50, sortOrder: 1 },
    { id: "unused", parentId: null, name: "Unused", weight: 10, conversionBase: 50, sortOrder: 1 },
    { id: "attendance", parentId: "unused", name: "Attendance", weight: 10, conversionBase: 50, sortOrder: 0 }
  ];
  const assessments = [
    { id: "a-midterm", categoryId: "midterm", title: "Midterm Exam" },
    { id: "a-finals", categoryId: "finals", title: "Final Examination" },
    { id: "a-attendance", categoryId: "attendance", title: "Attendance · Session 1" }
  ];

  for (const id of ["lecture", "major-exams", "midterm", "finals"]) {
    const category = categories.find(item => item.id === id);
    assert.equal(context.hasGradingAssessments(category, categories, assessments), true, `${id} should appear in the picker`);
  }
  assert.equal(context.hasGradingAssessments(categories.find(item => item.id === "attendance"), categories, assessments), true, "Attendance should be directly selectable");
  assert.equal(context.hasGradingAssessments(categories.find(item => item.id === "attendance"), categories, []), true, "Attendance should remain selectable before the first session is created");
  assert.equal(context.hasGradingAssessments(categories.find(item => item.id === "unused"), categories, assessments), false, "a non-attendance parent with only attendance descendants should stay out of the picker");
  assert.ok(source.includes("orderedCategoryTree(detail.categories).filter(category=>categoryHasGradingAssessments(category,detail.categories,detail.assessments)"), "the picker renders the full category tree");
  assert.ok(source.includes("orderedCategoryTree(categories).filter(category => categoryHasGradingAssessments(category, categories, assessments))"), "saved defaults can resolve parent and nested categories");
});

test("printable Collegiate sheet shows each root group's weighted course contribution across classes", () => {
  const helperStart = source.indexOf("function categoryDescendantIds(");
  const helperEnd = source.indexOf("\nfunction downloadGradeSheetXlsx(", helperStart);
  assert.ok(helperStart > 0 && helperEnd > helperStart, "print component helpers are present");
  const compiledHelpers = ts.transpileModule(source.slice(helperStart, helperEnd), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const gradeSource = fs.readFileSync("src/lib/grades.ts", "utf8")
    .replace('import { attendanceDays, consecutiveLateAbsences } from "./attendance";', "")
    .replace(/^export\s+/gm, "");
  const compiledGrades = ts.transpileModule(gradeSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText;
  const categoryPath = (category, categories) => {
    const names = [category.name];
    let parent = categories.find(item => item.id === category.parentId);
    const visited = new Set([category.id]);
    while (parent && !visited.has(parent.id)) {
      names.unshift(parent.name);
      visited.add(parent.id);
      parent = categories.find(item => item.id === parent.parentId);
    }
    return names.join(" / ");
  };
  const context = {
    categoryPath,
    attendanceDays: assessments => assessments,
    consecutiveLateAbsences: () => new Set()
  };
  vm.runInNewContext(compiledGrades + "\nthis.calculateGradeBreakdown = calculateGradeBreakdown;", context);
  vm.runInNewContext(compiledHelpers + "\nthis.componentContribution = gradeSheetComponentContribution;", context);

  const makeClass = (lectureWeight, labWeight, lectureScore, labScore) => {
    const categories = [
      { id: "lecture", parentId: null, name: "Lecture", weight: lectureWeight, conversionBase: 100, sortOrder: 0 },
      { id: "lecture-leaf", parentId: "lecture", name: "Lecture Work", weight: 100, conversionBase: 100, sortOrder: 0 },
      { id: "laboratory", parentId: null, name: "Laboratory", weight: labWeight, conversionBase: 100, sortOrder: 1 },
      { id: "laboratory-leaf", parentId: "laboratory", name: "Laboratory Work", weight: 100, conversionBase: 100, sortOrder: 0 }
    ];
    const assessments = [
      { id: "lecture-score", categoryId: "lecture-leaf", title: "Lecture Assessment", maxScore: 100, weight: null, dueDate: null },
      { id: "lab-score", categoryId: "laboratory-leaf", title: "Laboratory Assessment", maxScore: 100, weight: null, dueDate: null }
    ];
    const enrollment = {
      studentName: "AMBITO, JENSEN ANTON",
      scores: [
        { assessmentId: "lecture-score", points: lectureScore, remark: null },
        { assessmentId: "lab-score", points: labScore, remark: null }
      ]
    };
    return { categories, assessments, enrollments: [enrollment] };
  };

  const fcuClass = makeClass(60, 40, 58.983, 96.5);
  const lecture = context.componentContribution(fcuClass, fcuClass.enrollments[0], { name: "Lecture", percentage: 60 });
  const laboratory = context.componentContribution(fcuClass, fcuClass.enrollments[0], { name: "Laboratory", percentage: 40 });
  assert.equal(lecture, 35.39);
  assert.equal(laboratory, 38.6);
  assert.equal(Number((lecture + laboratory).toFixed(2)), 73.99);

  const differentlyWeightedClass = makeClass(70, 30, 80, 90);
  assert.equal(context.componentContribution(differentlyWeightedClass, differentlyWeightedClass.enrollments[0], { name: "Lecture", percentage: 70 }), 56);
  assert.equal(context.componentContribution(differentlyWeightedClass, differentlyWeightedClass.enrollments[0], { name: "Laboratory", percentage: 30 }), 27);

  const printSectionStart = source.indexOf('<table className="print-grade-table generic-print-grade-table">');
  const printSectionEnd = source.indexOf("</table>", printSectionStart);
  const printTable = source.slice(printSectionStart, printSectionEnd);
  assert.ok(printTable.includes("gradeSheetComponentSummary(detail,enrollment,component)"), "each printable component cell shows both raw and weighted values");
  assert.ok(printTable.includes("gradeSheetEnrollmentBreakdown(detail,enrollment)"), "printable Final Grades sheet computes its total from the shared grade engine");
  assert.ok(printTable.includes('rawTotalPercent.toFixed(2)+"%"'), "printable Final Grades shows the raw two-decimal course total");
  assert.ok(source.includes('{classSection === "final" && <section id="class-section-final"'), "the same print component is reached from each class Final Grades preview");
});

function loadScorebookExportGuard() {
  const guardSource = fs.readFileSync("src/lib/scorebook-export-guard.ts", "utf8");
  const compiledGuard = ts.transpileModule(guardSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  const context = { exports: {} };
  vm.runInNewContext(compiledGuard, context);
  return context.exports.ensureScorebookExportReady;
}

test("scorebook export waits for both pending save queues before becoming ready", async () => {
  const ensureReady = loadScorebookExportGuard();
  const calls = [];
  let releaseWorkbook;
  let releaseAttendance;
  let markAttendanceStarted;
  const workbookSave = new Promise(resolve => { releaseWorkbook = resolve; });
  const attendanceSave = new Promise(resolve => { releaseAttendance = resolve; });
  const attendanceStarted = new Promise(resolve => { markAttendanceStarted = resolve; });

  const ready = ensureReady(
    async () => { calls.push("workbook-start"); return workbookSave; },
    async () => { calls.push("attendance-start"); markAttendanceStarted(); return attendanceSave; },
    () => true
  );

  assert.equal(calls.join("|"), "workbook-start", "attendance flush waits until score writes finish");
  releaseWorkbook(true);
  await attendanceStarted;
  assert.equal(calls.join("|"), "workbook-start|attendance-start", "export readiness waits for the attendance queue too");
  releaseAttendance(true);
  assert.equal(await ready, true);
});

test("scorebook export repeats the flush cycle if a new edit arrives during queue draining", async () => {
  const ensureReady = loadScorebookExportGuard();
  const calls = [];
  let completedCycles = 0;
  const ready = await ensureReady(
    async () => { calls.push("workbook"); return true; },
    async () => { calls.push("attendance"); return true; },
    () => ++completedCycles >= 2
  );
  assert.equal(ready, true);
  assert.deepEqual(calls, ["workbook", "attendance", "workbook", "attendance"]);
});

test("scorebook export gate fails closed when either save queue fails", async () => {
  const ensureReady = loadScorebookExportGuard();
  let attendanceCalled = false;
  assert.equal(
    await ensureReady(async () => false, async () => { attendanceCalled = true; return true; }, () => true),
    false,
    "failed workbook writes block the export"
  );
  assert.equal(attendanceCalled, false, "do not start later queue work after the first queue fails");

  assert.equal(
    await ensureReady(async () => true, async () => false, () => true),
    false,
    "failed attendance writes block the export"
  );
});

test("all data-bearing scorebook export entry points await the shared save gate", () => {
  const functionBody = (startMarker, endMarker) => {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `expected function section: ${startMarker}`);
    return source.slice(start, end);
  };

  const pdf = functionBody('async function printFinalGradesPdf(', 'async function saveProfile(');
  assert.ok(pdf.indexOf('await ensureScorebookExportSaved(detail.id)') < pdf.indexOf('setPrintMode('));

  const isoExcel = functionBody('async function exportIsoGradesExcel()', 'async function exportGrades()');
  assert.ok(isoExcel.indexOf('renderIsoExcelSealPng()') < isoExcel.indexOf('await ensureScorebookExportSaved(detail.id)'));
  assert.ok(isoExcel.indexOf('await ensureScorebookExportSaved(detail.id)') < isoExcel.indexOf('fetch("/api/teacher/subjects/"'));

  const genericExcel = functionBody('async function exportGrades()', 'async function exportRecordScoresExcel()');
  assert.ok(genericExcel.indexOf('renderGenericGradeHeaderPng(') < genericExcel.indexOf('await ensureScorebookExportSaved(detail.id)'));
  assert.ok(genericExcel.indexOf('await ensureScorebookExportSaved(detail.id)') < genericExcel.indexOf('downloadFcuGradeXlsx('));

  const recordScores = functionBody('async function exportRecordScoresExcel()', 'async function downloadScoreCsv(');
  assert.ok(recordScores.indexOf('await ensureScorebookExportSaved(detail.id)') < recordScores.indexOf('downloadGradeSheetXlsx('));
  assert.match(recordScores, /const exportDetail = await ensureScorebookExportSaved\(detail\.id\)/);

  const csv = functionBody('async function downloadScoreCsv(blank=false)', 'async function previewBulkScores(');
  assert.match(csv, /const exportDetail = blank \? detail : await ensureScorebookExportSaved\(detail\.id\)/,
    "populated CSV waits for saves while the blank template remains independent");
  assert.match(csv, /exportDetail\.enrollments/, "CSV uses the latest committed class snapshot after saving");
});


test("self-service profile writes use a revalidated tenant principal and bounded request body", () => {
  const route = fs.readFileSync("src/app/api/profile/route.ts", "utf8");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /id: user\.id[\s\S]*schoolId: user\.schoolId[\s\S]*role: user\.role/);
  assert.match(route, /isDemo: user\.isDemo/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_PROFILE_BODY_BYTES\)/);
  assert.match(route, /MAX_PROFILE_BODY_BYTES = 256 \* 1024/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /status: 413/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /user\.isDemo[\s\S]*status: 423/);
  assert.match(route, /tx\.user\.updateMany/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.match(route, /tx\.school\.update/);
  assert.doesNotMatch(route, /\bprisma\./, "the profile handler must not escape through root Prisma");
  assert.match(route, /SchoolPrincipalContextError/);
});


test("profile transaction binds the current session generation when the session exposes one", () => {
  const route = fs.readFileSync("src/app/api/profile/route.ts", "utf8");
  assert.match(route, /sessionVersion = "sessionVersion" in user/);
  assert.match(route, /\{ sessionVersion \}/);
});

test("profile route validates the session before reading an optional session generation", () => {
  const route = fs.readFileSync("src/app/api/profile/route.ts", "utf8");
  assert.ok(route.indexOf("if (!user)") < route.indexOf("const sessionVersion ="), "a missing session must be rejected before optional property access");
});
