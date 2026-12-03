const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const helperSource = fs.readFileSync("src/lib/export-filename.ts", "utf8");
const compiled = ts.transpileModule(helperSource.replace(/^export\\s+/gm, ""), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
}).outputText;
const context = {};
vm.runInNewContext(
  compiled + "\\nthis.classExportFilename = classExportFilename; this.classExportFilenameBase = classExportFilenameBase;",
  context
);

test("class exports use school short name and course code as their filename", () => {
  assert.equal(context.classExportFilename("FCU", "ECE 6", "xlsx"), "FCU - ECE 6.xlsx");
  assert.equal(context.classExportFilename("FCU", "ECE 6", "pdf"), "FCU - ECE 6.pdf");
});

test("class export filenames sanitize invalid path characters without losing readable names", () => {
  assert.equal(context.classExportFilename("SAGA / Demo", "ECE: 6/1", "xlsx"), "SAGA - Demo - ECE- 6-1.xlsx");
  assert.equal(context.classExportFilename("  ", "  ", "pdf"), "SCHOOL - COURSE.pdf");
  assert.equal(context.classExportFilename("Filamér", "ECE–6", "xlsx"), "Filamér - ECE–6.xlsx");
});

test("Excel and PDF export paths share the tenant-aware class filename helper", () => {
  const portal = fs.readFileSync("src/components/Portal.tsx", "utf8");
  const route = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts", "utf8");
  assert.match(portal, /classExportFilenameBase\\(user\\.school\\.shortName, detail\\.code\\)/);
  assert.match(portal, /classExportFilename\\(user\\.school\\.shortName, detail\\.code, "xlsx"\\)/);
  assert.match(route, /classExportFilename\\(teacher\\.school\\.shortName, subject\\.code, "xlsx"\\)/);
  assert.match(portal, /link\\.download = classExportFilename\\(user\\.school\\.shortName, detail\\.code, "xlsx"\\)/);
});
