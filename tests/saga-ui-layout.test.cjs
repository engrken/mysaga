const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("the apex domain always receives the marketing landing page while app hosts retain dashboard routing", () => {
  const page = read("src/app/page.tsx");
  assert.ok(page.includes('new Set(["sagaportal.online", "www.sagaportal.online"])'));
  assert.ok(page.includes("await headers()"));
  assert.ok(page.includes("if (!isMarketingHost)"));
  assert.ok(page.includes('if (user) redirect("/dashboard")'));
  assert.ok(page.includes("<LandingPage showLandingAd={isMarketingHost} />"));
  assert.ok(!page.includes("redirect(\"https://my.sagaportal.online"));
});

test("marketing calls to action open the application portal and preserve the intended destinations", () => {
  const landing = read("src/components/LandingPage.tsx");
  assert.ok(landing.includes('const portalBase = "https://my.sagaportal.online"'));
  assert.ok(landing.includes('saga-primary-cta" href={signIn}>Get Started'));
  assert.ok(landing.includes("Check grades with Student ID ↗"));
  assert.ok(landing.includes("Try interactive demo ↗"));
  assert.ok(landing.includes("const quickCheck = `${portalBase}/quick-check`"));
  assert.ok(landing.includes("const demo = `${portalBase}/demo`"));
  assert.ok(!landing.includes('href="/quick-check"'));
  assert.ok(!landing.includes('href="/demo"'));
});

test("OMR is identified as a planned capability and is not advertised as already available", () => {
  const landing = read("src/components/LandingPage.tsx");
  assert.ok(landing.includes('title: "OMR integration"'));
  assert.ok(landing.includes('status: "Planned"'));
  assert.ok(landing.includes("planned as a future extension"));
  assert.ok(landing.includes("feature.status &&"));
});

test("student Edit Student fields use the responsive grid, explicit spans and overflow-safe wrappers", () => {
  const roster = read("src/components/TenantRoster.tsx");
  const css = read("src/app/ui-refactor.css");
  assert.ok(roster.includes('isStudentRoster ? "roster-edit-grid" : "row g-3"'));
  for (const name of ["name", "single", "wide"]) {
    assert.ok(roster.includes("roster-edit-field--" + name));
  }
  assert.ok(css.includes("grid-template-columns: repeat(2, minmax(0, 1fr))"));
  assert.ok(css.includes("grid-template-columns: repeat(6, minmax(0, 1fr))"));
  assert.match(css, /\.roster-edit-field\s*\{[^}]*min-width: 0/s);
  assert.match(css, /\.roster-edit-field--name\s*\{[^}]*grid-column: 1 \/ -1/s);
  assert.match(css, /\.roster-edit-field--wide\s*\{[^}]*grid-column: span 2/s);
});

test("student roster filters use aligned labels, 40px controls and a blue keyboard focus state", () => {
  const roster = read("src/components/TenantRoster.tsx");
  const css = read("src/app/ui-refactor.css");
  assert.ok(roster.includes("roster-filter-form"));
  assert.match(css, /\.roster-filter-form\s*\{[^}]*align-items: end/s);
  assert.match(css, /height: 40px/);
  assert.match(css, /font-weight: 600/);
  assert.match(css, /rgba\(59, 130, 246/);
  assert.match(css, /data-bs-theme="dark"[\s\S]*?color: #cbd5e1/);
});

test("login form appears ahead of class invitation fields and the authentication panel starts at the top", () => {
  const login = read("src/app/login/page.tsx");
  const css = read("src/app/ui-refactor.css");
  assert.ok(login.includes('className="auth-signin-form"'));
  assert.ok(login.includes('className="auth-join-panel'));
  assert.ok(login.includes("auth-sponsor-placement"));
  assert.ok(css.indexOf(".auth-form-wrap > .auth-signin-form { order: 4; }") <
            css.indexOf(".auth-form-wrap > .auth-join-panel { order: 9; }"));
  assert.match(css, /\.auth-panel\s*\{[^}]*place-items: start center/s);
});

test("the landing page ad unit is opt-in and requires a numeric ad-slot ID", () => {
  const landing = read("src/components/LandingPage.tsx");
  const ad = read("src/components/ads/LandingPageAdPlacement.tsx");
  const layout = read("src/app/layout.tsx");
  assert.ok(landing.includes("showLandingAd && <LandingPageAdPlacement />"));
  assert.ok(ad.includes("NEXT_PUBLIC_ADSENSE_LANDING_SLOT"));
  assert.match(ad, /const isConfigured = \/\^\\d\+\$\/\.test\(slot\);/);
  assert.ok(ad.includes("if (!isConfigured) return null"));
  assert.ok(ad.includes('const PUBLISHER_ID = "ca-pub-7416698538862641"'));
  assert.ok(ad.includes("data-ad-slot={slot}"));
  assert.ok(layout.includes("ca-pub-7416698538862641"));
});

test("the UI regression tests run as part of build and the standard test suite", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, "0.29.0-beta.1");
  assert.ok(pkg.scripts.build.includes("npm run test:ui-layout"));
  assert.ok(pkg.scripts.test.includes("npm run test:ui-layout"));
  assert.equal(pkg.scripts["test:ui-layout"], "node --test tests/saga-ui-layout.test.cjs");
});
