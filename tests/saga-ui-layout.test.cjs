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
  assert.ok(!page.includes('redirect("https://my.sagaportal.online'));
});

test("marketing navigation and school-first hero preserve application destinations", () => {
  const landing = read("src/components/LandingPage.tsx");
  assert.ok(landing.includes('const portalBase = "https://my.sagaportal.online"'));
  assert.ok(landing.includes('id="features"'));
  assert.ok(landing.includes('className="saga-school-panel saga-hero-school"'));
  assert.ok(landing.includes('href={signIn}>Sign in'));
  assert.ok(landing.includes('href={register}>Create account'));
  assert.ok(landing.includes("Just checking a grade? Go to Quick Check →"));
  assert.ok(landing.includes("const quickCheck = `${portalBase}/quick-check`"));
  assert.ok(landing.includes("const demo = `${portalBase}/demo`"));
  for (const label of ["Features", "Try Demo", "How it works", "Plans", "Privacy", "Terms"]) {
    assert.ok(landing.includes(">" + label + "</Link>"));
  }
  assert.ok(!landing.includes('href="/quick-check"'));
  assert.ok(!landing.includes('href="/demo"'));
});

test("the gradebook showcase displays the stated weights and live course preview", () => {
  const landing = read("src/components/LandingPage.tsx");
  for (const item of ["ECE 18 • Wireless Systems", "First Semester • 2026–2027", "Major Exams", "Exercises", "Quizzes &amp; Assignments", "Attendance", "100% total"]) {
    assert.ok(landing.includes(item));
  }
  assert.ok(landing.includes('style={{ width: "50%" }}'));
  assert.ok(landing.includes('style={{ width: "25%" }}'));
  assert.ok(landing.includes('style={{ width: "15%" }}'));
  assert.ok(landing.includes('style={{ width: "10%" }}'));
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

test("login page renders sign-in, class join, and sponsor in row one with a full-width hero in row two", () => {
  const login = read("src/app/login/page.tsx");
  const css = read("src/app/public-pages.css");
  const sponsor = read("src/components/monetization/LoginSponsorPlacement.tsx");
  const signIn = login.indexOf('className="auth-login-column"');
  const invitation = login.indexOf('className="auth-join-panel"');
  const partner = login.indexOf('className="auth-sponsor-placement"');
  const branding = login.indexOf('className="auth-art auth-art--banner"');
  assert.ok(signIn >= 0 && signIn < invitation);
  assert.ok(invitation < partner && partner < branding);
  assert.ok(login.includes("WELCOME BACK"));
  assert.ok(login.includes('className="auth-credentials-card"'));
  assert.ok(login.includes('className="auth-signin-form"'));
  assert.ok(login.includes("Continue with Google"));
  assert.ok(login.includes("forgot-password?schoolId="));
  assert.ok(login.includes("Your progress,"));
  assert.ok(css.includes("grid-template-columns: repeat(3, minmax(0, 1fr))"));
  assert.ok(css.includes("grid-column: 1;"));
  assert.ok(css.includes("grid-column: 2;"));
  assert.ok(css.includes("grid-column: 3;"));
  assert.ok(css.includes(".auth-shell--three-column .auth-login-column {\n  padding: clamp(18px, 2vw, 26px);"));
  assert.ok(css.includes(".auth-shell--three-column .auth-login-column .auth-credentials-card"));
  assert.ok(css.includes("@media (min-width: 768px)"));
  assert.ok(css.includes("@media (max-width: 767px)"));
  assert.ok(css.includes("height: 100svh;"));
  assert.ok(css.includes("overflow: hidden;"));
  assert.ok(css.includes("overflow-y: auto;"));
  assert.ok(css.includes("auth-join-submit"));
  assert.ok(css.includes("auth-login-footer"));
  assert.ok(css.includes(".auth-art.auth-art--banner"));
  assert.ok(css.includes("border-radius: 22px;"));
  assert.ok(css.includes("linear-gradient(105deg"));
  assert.ok(css.includes("max-width: 1023px"));
  assert.ok(sponsor.includes('alt="BahaySuite"'));
  assert.ok(sponsor.includes("bahaysuite-logo.png"));
  assert.ok(sponsor.includes("Explore BahaySuite"));
  assert.ok(sponsor.includes("auth-sponsor-features"));
  assert.ok(login.includes("auth-join-form-fields"));
  assert.ok(login.includes("event.target.value.toUpperCase()"));
  assert.ok(login.includes("auth-spinner"));
  assert.ok(login.includes('viewBox="0 0 48 48"'));
});

test("login authentication, invitation, and query-parameter handlers remain in place", () => {
  const login = read("src/app/login/page.tsx");
  assert.ok(login.includes('fetch("/api/auth/class-invitation/join"'));
  assert.ok(login.includes('fetch("/api/auth/login"'));
  assert.ok(login.includes('new URL("/api/auth/google"'));
  assert.ok(login.includes('params.get("schoolId")'));
  assert.ok(login.includes('params.get("studentNumber")'));
  assert.ok(login.includes("/forgot-password?schoolId="));
});

test("the landing page ad unit is opt-in and requires a numeric ad-slot ID", () => {
  const landing = read("src/components/LandingPage.tsx");
  const ad = read("src/components/ads/LandingPageAdPlacement.tsx");
  const layout = read("src/app/layout.tsx");
  assert.ok(landing.includes("showLandingAd && <LandingPageAdPlacement />"));
  assert.ok(ad.includes("NEXT_PUBLIC_ADSENSE_LANDING_SLOT"));
  assert.ok(ad.includes('const isConfigured = /^\\d+$/.test(slot);'));
  assert.ok(ad.includes("if (!isConfigured) return null"));
  assert.ok(ad.includes('const PUBLISHER_ID = "ca-pub-7416698538862641"'));
  assert.ok(ad.includes("data-ad-slot={slot}"));
  assert.ok(layout.includes("ca-pub-7416698538862641"));
});

test("the UI regression tests run as part of build and the standard test suite", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, "0.30.0-beta.5");
  assert.ok(pkg.scripts.build.includes("npm run test:ui-layout"));
  assert.ok(pkg.scripts.test.includes("npm run test:ui-layout"));
  assert.equal(pkg.scripts["test:ui-layout"], "node --test tests/saga-ui-layout.test.cjs");
});
