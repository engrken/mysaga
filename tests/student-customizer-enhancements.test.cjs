const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = r => fs.readFileSync(path.resolve(__dirname, "..", r), "utf8");

test("existing customizer contract strings are preserved", () => {
  const c = read("src/components/student-portal/PortalCustomizer.tsx");
  const t = read("src/components/student-portal/types.ts");
  for (const s of ["Default Light Glass", "Soft Midnight Blue Glass", "Classic Original Theme", "Sunlit Study Room", "Blurred Café", "Minimal Silk", "Mesh Gradient", "Reset to Original", "allowFreeform = true", "Freeform window positioning is available only on Academic Overview"]) assert.ok(c.includes(s), s);
  assert.match(c, /disabled=\{!allowFreeform && value === "freeform"\}/);
  assert.match(c, /drag the small handle above each overview module/i);
  for (const s of ["Rose", "Amber", "Violet", "Emerald", "Ocean Blue", 'url.protocol === "https:"', "STUDENT_PORTAL_DEFAULTS", "modules: { metrics: true, insights: true, courses: true }", "modulePositions: { metrics: { x: 0, y: 0 }, insights: { x: 0, y: 0 }, courses: { x: 0, y: 0 } }", "panelPosition: { x: 0, y: 0 }"]) assert.ok(t.includes(s), s);
});

test("custom image is validated and test-loaded before it is applied", () => {
  const c = read("src/components/student-portal/PortalCustomizer.tsx");
  assert.match(c, /safeStudentBackgroundUrl\(raw\)/);
  assert.match(c, /probe\.onerror/);
  assert.doesNotMatch(c, /localStorage|sessionStorage/);
});

test("Midnight Glass wallpapers never override custom images and cover portal + demo", () => {
  const css = read("src/components/student-portal/student-wallpapers.css");
  for (const w of ["sunlit", "cafe", "silk", "mesh"]) {
    assert.ok(css.includes(`[data-student-glass-theme="dark-glass"][data-student-wallpaper="${w}"] .main-area`));
    assert.ok(css.includes(`main[data-student-glass-theme="dark-glass"][data-student-wallpaper="${w}"]`));
  }
  assert.doesNotMatch(css, /data-student-wallpaper="custom"/);
});
