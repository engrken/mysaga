const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("release manifest, npm package and lockfile agree", () => {
  const pkg = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  const releases = JSON.parse(read("src/data/releases.json"));
  assert.equal(pkg.version, lock.version);
  assert.equal(pkg.version, lock.packages[""].version);
  assert.equal(pkg.version, releases[0].version);
  assert.ok(releases[0].changes.length > 0);
  assert.match(pkg.scripts["version:fix"], /bump-release\.mjs fix/);
  assert.match(pkg.scripts["version:feature"], /bump-release\.mjs feature/);
});

test("release bump policy distinguishes fixes, features and breaking updates", async () => {
  const { nextReleaseVersion } = await import(pathToFileURL(path.join(root, "scripts/bump-release.mjs")).href);
  assert.equal(nextReleaseVersion("0.2.0-beta.1", "fix"), "0.2.0-beta.2");
  assert.equal(nextReleaseVersion("0.2.0-beta.9", "feature"), "0.3.0-beta.1");
  assert.equal(nextReleaseVersion("0.2.0-beta.1", "major"), "1.0.0-beta.1");
  assert.equal(nextReleaseVersion("1.4.0", "fix"), "1.4.1-beta.1");
  assert.throws(() => nextReleaseVersion("bad", "fix"));
  assert.throws(() => nextReleaseVersion("1.2.3", "other"));
});

test("global footer uses committed version and deployment build, including privacy link", () => {
  const layout = read("src/app/layout.tsx");
  const footer = read("src/components/SiteFooter.tsx");
  const css = read("src/app/globals.css");
  assert.match(layout, /<SiteFooter\s*\/>/);
  assert.match(footer, /packageJson\.version/);
  assert.match(footer, /VERCEL_GIT_COMMIT_SHA/);
  assert.match(footer, /href="\/privacy"/);
  assert.match(footer, /href="\/updates"/);
  assert.match(footer, /What&apos;s New/);
  assert.match(footer, /Latest SAGA update/);
  assert.match(footer, /latestUpdate/);
  assert.match(footer, /All rights reserved/);
  assert.match(footer, /href="\/terms"/);
  assert.match(footer, /saga-site-footer-links/);
  assert.match(footer, /saga-site-footer-bottom/);
  assert.doesNotMatch(footer, /SCHOOL ASSESSMENT, GRADING|An independently operated|SAGA PORTAL SUPPORT/);
  assert.ok(!footer.includes('href="/support"'), "Support links are intentionally kept out of the compact global footer.");
  assert.match(footer, /aria-label="SAGA Portal footer"/);
  assert.match(footer, /Engr\. Bulquerin/);
  assert.match(css, /@media print\{[\s\S]*?\.saga-site-footer\{display:none!important\}/);
  assert.doesNotMatch(read("src/components/LandingPage.tsx"), /<footer className="saga-footer">/);
});

test("global footer surfaces a concise latest-update teaser and links to the full release history", () => {
  const footer = read("src/components/SiteFooter.tsx");
  const css = read("src/app/site-footer.css");
  assert.match(footer, /import releases from "@\/data\/releases\.json"/);
  assert.match(footer, /const latestRelease = releases\[0\]/);
  assert.match(footer, /"footerSummary" in latestRelease/);
  assert.match(footer, /latestRelease\.footerSummary/);
  assert.match(footer, /className="saga-site-footer-latest"/);
  assert.match(footer, /aria-label=\{\`Latest SAGA update:/);
  assert.match(css, /\.saga-site-footer-latest-text/);
  assert.match(css, /-webkit-line-clamp: 2/);
  assert.ok(footer.includes('href="/updates"'), "The latest update opens the complete public release history.");
});

test("public release history follows the shared version manifest", () => {
  const page = read("src/app/updates/page.tsx");
  assert.match(page, /releases\.map\(/);
  assert.match(page, /packageJson\.version/);
  assert.match(page, /VERCEL_GIT_COMMIT_SHA/);
});

test("public release page shows executive notes and build IDs without PR implementation logs", () => {
  const page = read("src/app/updates/page.tsx");
  const releases = JSON.parse(read("src/data/releases.json"));
  assert.doesNotMatch(page, /pullRequests|IMPLEMENTATION RECORD|Change-by-change history/);
  assert.match(page, /entry\.deploymentBuildId/);
  assert.match(page, /Deployment build/);
  assert.ok(releases.every(entry => Object.hasOwn(entry, "deploymentBuildId")));
  assert.equal(releases[0].version, JSON.parse(read("package.json")).version);
  assert.equal(releases[0].version, "0.60.0-beta.6");
  assert.equal(releases[0].date, "2026-12-21");
  assert.equal(releases[0].kind, "fix");
  assert.equal(releases[0].footerSummary, "Added confirmed deletion for students’ private lesson notes.");
  assert.ok(releases[0].changes.some(change => change.includes("permanently delete their saved note")));
  assert.ok(releases[0].changes.some(change => change.includes("preview notes are not loaded, saved or deleted")));
  assert.ok(releases[1].changes.some(change => change.includes("temporary local edits and no student notes API requests or writes")));
  assert.ok(releases[1].changes.some(change => change.includes("authenticated lesson-scoped API")));
  assert.ok(releases[2].changes.some(change => change.includes("full-screen Quiz, Lesson, Assignment and Resource Studio layering")));
  assert.ok(releases[2].changes.some(change => change.includes("My study notes dialog in the lesson reader header")));
  assert.equal(releases[0].deploymentBuildId, null, "The current deployment build is supplied by Vercel at runtime.");
});


test("login privacy notice is version-aware, accessible, and school-aware", () => {
  const component = read("src/components/LoginPrivacyNotice.tsx");
  const login = read("src/app/login/page.tsx");
  const fullNotice = read("src/app/privacy/page.tsx");
  const version = read("src/lib/privacy-notice.ts");

  assert.match(login, /<LoginPrivacyNotice schoolId=\{schoolId\} \/>/);
  assert.match(component, /role="dialog"/);
  assert.match(component, /aria-modal="true"/);
  assert.match(component, /localStorage\.getItem\(STORAGE_KEY\)/);
  assert.match(component, /localStorage\.setItem\(STORAGE_KEY, "seen"\)/);
  assert.match(component, /useSyncExternalStore/);
  assert.doesNotMatch(component, /setOpen\(/);
  assert.match(component, /SAGA_PRIVACY_NOTICE_VERSION/);
  assert.match(component, /const privacyHref = schoolId/);
  assert.match(component, /Access to an external/);
  assert.doesNotMatch(component, /anyone who obtains the sharing link/);
  assert.match(component, /does not load AdSense or display ads/);
  assert.match(component, /public Learning\s+Hub article pages only/);
  assert.match(component, /Google\s+Ads Settings/);
  assert.match(component, /Republic Act No\. 10173/);
  assert.match(component, /not blanket consent/);
  assert.match(component, /SAGA Portal processes account details and school records/);
  assert.doesNotMatch(component, /<h3>/);
  assert.match(component, /Read the full Privacy Notice/);
  assert.match(fullNotice, /SAGA_PRIVACY_NOTICE_VERSION/);
  assert.match(fullNotice, /SAGA_PRIVACY_NOTICE_EFFECTIVE_DATE/);
  assert.match(version, /SAGA_PRIVACY_NOTICE_VERSION = "2\.21"/);
});

test("privacy-notice styles support mobile layouts, focus visibility and reduced motion", () => {
  const css = read("src/app/site-footer.css");
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /@media \(max-width: 560px\)/);
  assert.match(css, /saga-site-footer-latest/);
  assert.match(css, /-webkit-line-clamp: 2/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /max-height: min\(72dvh, 560px\)/);
});
