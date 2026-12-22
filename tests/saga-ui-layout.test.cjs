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
  assert.ok(page.includes("return <LandingPage />;"));
  assert.ok(!page.includes("showLandingAd"));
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

test("the gradebook showcase is explicitly sample data and displays the stated illustrative weights", () => {
  const landing = read("src/components/LandingPage.tsx");
  for (const item of ["Sample course · Gradebook preview", "Illustrative values · No real student data", "SAMPLE", "Major Exams", "Exercises", "Quizzes &amp; Assignments", "Attendance", "100% total"]) {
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
  for (const name of ["name-part", "single", "wide"]) {
    assert.ok(roster.includes("roster-edit-field--" + name));
  }
  for (const [id, label] of [
    ["roster-edit-first-name", "First Name"],
    ["roster-edit-middle-name", "Middle Name"],
    ["roster-edit-last-name", "Last Name"]
  ]) {
    assert.ok(roster.includes('id="' + id + '"'), "Missing " + label + " input.");
  }
  const middleNameStart = roster.indexOf('id="roster-edit-middle-name"');
  const middleNameInput = roster.slice(middleNameStart, roster.indexOf("/>", middleNameStart));
  assert.ok(!middleNameInput.includes("required"), "Middle Name must remain optional.");
  assert.ok(roster.includes("middleName: editMiddleName.trim() || null"));
  assert.ok(roster.includes("value={editFirstName} maxLength={120} required"));
  assert.ok(roster.includes("value={editLastName} maxLength={120} required"));
  const api = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  assert.ok(api.includes("firstName: z.string().trim().min(1).max(120).optional()"));
  assert.ok(api.includes(String.raw`split(/\s+/)`), "Legacy full-name parsing must split on whitespace.");
  assert.ok(api.includes("...(nameData ?? {})"));
  assert.ok(css.includes("grid-template-columns: repeat(2, minmax(0, 1fr))"));
  assert.ok(css.includes("grid-template-columns: repeat(6, minmax(0, 1fr))"));
  assert.match(css, /\.roster-edit-field\s*\{[^}]*min-width: 0/s);
  assert.match(css, /\.roster-edit-field--name-part\s*\{[^}]*grid-column: 1 \/ -1/s);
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


test("student roster row actions and School Administration requests use compact responsive controls", () => {
  const roster = read("src/components/TenantRoster.tsx");
  const requests = read("src/components/StudentDirectoryRequestPanel.tsx");
  const createAccount = read("src/components/CreatePortalAccountAction.tsx");
  const removal = read("src/components/StudentSchoolRemovalAction.tsx");
  const css = read("src/app/ui-refactor.css");

  assert.ok(roster.includes("roster-data-table"));
  assert.ok(roster.includes("roster-status-stack"));
  assert.ok(roster.includes("roster-row-actions"));
  assert.ok(roster.includes("roster-actions-cell"));

  assert.ok(requests.includes("student-directory-requests-panel"));
  assert.ok(requests.includes("student-directory-request-card"));
  assert.ok(requests.includes("student-directory-request-actions"));
  assert.ok(requests.includes("Approve request for "));
  assert.ok(requests.includes("Reject request for "));

  assert.ok(createAccount.includes('"Create Portal Account for " + fullName'));
  assert.ok(createAccount.includes('"Create account"'));
  assert.ok(removal.includes('"Remove from School: "+entry.fullName'));
  assert.ok(removal.includes('archived?"Restore":"Remove"'));

  assert.match(css, /\.roster-action-btn\s*\{[^}]*min-height: 29px/s);
  assert.match(css, /\.roster-row-actions\s*\{[^}]*flex-wrap: wrap/s);
  assert.match(css, /\.student-directory-request-action\s*\{[^}]*min-height: 29px/s);
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*?\.student-directory-request-card\s*\{[^}]*flex-direction: column/s);
  assert.match(css, /\.tenant-roster-page\[data-bs-theme="dark"\] \.student-directory-request-card/);
  assert.ok(css.includes("prefers-reduced-motion: reduce"));
});

test("login page keeps class invitation access and contains no sponsored placement", () => {
  const login = read("src/app/login/page.tsx");
  const css = read("src/app/public-pages.css");
  const markup = login.slice(login.lastIndexOf("  return ("));
  const left = markup.indexOf('className="auth-left-column"');
  const join = markup.indexOf('className="auth-join-panel"');
  const hero = markup.indexOf('className="auth-hero-copy"');
  const right = markup.indexOf('className="auth-right-column"');
  const signIn = markup.indexOf('className="auth-login-column"');

  assert.ok(left >= 0 && left < join);
  assert.ok(join < hero && hero < right && right < signIn);
  assert.ok(markup.includes('className="auth-shell auth-shell--split-layout"'));
  assert.ok(markup.includes("Need to join a class instead? Use an invitation code below."));
  assert.ok(markup.includes("SAGA · SCHOOL GRADE PORTAL"));
  assert.ok(markup.includes("Your progress, in one place."));
  assert.ok(markup.includes("A secure space to follow your classes and academic progress."));
  assert.ok(markup.includes("Sign in to your account"));
  assert.ok(markup.includes("Teachers and students can sign in with email."));
  assert.ok(markup.includes("Continue with Google"));
  assert.ok(markup.includes("auth-join-form-fields"));
  assert.ok(markup.includes("auth-join-submit"));
  assert.doesNotMatch(login, /LoginSponsorPlacement|auth-sponsor-placement|BahaySuite|SPONSORED PARTNER/i);
  assert.ok(css.includes(".auth-shell.auth-shell--split-layout"));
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


test("student registration hides the read-only directory name while retaining server-backed verification", () => {
  const registration = read("src/app/register/page.tsx");
  assert.ok(!registration.includes("studentOfficialName"));
  assert.ok(!registration.includes("Official name (school directory)"));
  assert.ok(!registration.includes("Your official name is retrieved from your school's Student Directory"));
  assert.ok(!registration.includes("studentDirectoryName"));
  assert.ok(registration.includes('fetch("/api/auth/student-registration-name"'));
  assert.ok(registration.includes('typeof data?.fullName === "string" && data.fullName.trim()'));
  assert.ok(registration.includes('studentDirectoryLookup === "matched"'));
  assert.ok(registration.includes("Student Directory record verified."));
  assert.ok(registration.includes("StudentDirectoryRequestForm"));
});

test("login form fields use consistent spacing and keep password recovery aligned with its label", () => {
  const login = read("src/app/login/page.tsx");
  const css = read("src/app/public-pages.css");
  assert.ok(login.includes('className="auth-signin-title"'));
  assert.ok(login.includes('className="auth-method-label"'));
  assert.ok(login.includes('className="auth-password-label-row"'));
  assert.ok(login.includes('className="auth-forgot-password"'));
  assert.ok(!login.includes('className="text-end mt-2"'));
  assert.ok(css.includes(".auth-shell--split-layout .auth-signin-form"));
  assert.ok(css.includes("min-height: 48px;"));
  assert.ok(css.includes(".auth-password-label-row"));
  assert.ok(css.includes(".auth-directory-status--matched"));
});

test("AdSense is fail-closed, publisher-configured, CMP-gated, and limited to valid public Learning Hub pages", () => {
  const rootLayout = read("src/app/layout.tsx");
  const learningLayout = read("src/app/learn/layout.tsx");
  const listing = read("src/app/learn/page.tsx");
  const article = read("src/app/learn/[slug]/page.tsx");
  const loader = read("src/components/LearningHubAdSenseLoader.tsx");
  const config = read("src/lib/adsense.ts");
  const adsTxt = read("src/app/ads.txt/route.ts");
  const portal = read("src/components/Portal.tsx");
  const landing = read("src/components/LandingPage.tsx");
  const login = read("src/app/login/page.tsx");
  const loginPrivacy = read("src/components/LoginPrivacyNotice.tsx");

  assert.ok(config.includes('process.env.SAGA_ADSENSE_CMP_READY !== "true"'));
  assert.ok(config.includes('process.env.SAGA_ADSENSE_EDITORIAL_REVIEW_READY !== "true"'));
  assert.ok(config.includes("process.env.ADSENSE_PUBLISHER_ID"));
  assert.ok(config.includes('new RegExp("^[0-9]{16}$")'));
  assert.ok(config.includes('"sagaportal.online"'));
  assert.ok(config.includes('"www.sagaportal.online"'));
  assert.ok(loader.includes('requestHeaders.get("host")'));
  assert.ok(loader.includes('requestHeaders.get("x-forwarded-host")'));
  assert.ok(loader.includes("isPublicAdSenseHost(hostname)"));
  assert.ok(loader.includes('<script async src={scriptSrc} crossOrigin="anonymous" />'));
  assert.ok(!listing.includes("<LearningHubAdSenseLoader />"), "The Learning Hub index is a navigation page and remains ad-free.");
  assert.ok(article.includes("<LearningHubAdSenseLoader />"));
  assert.ok(adsTxt.includes("getAdSensePublisherId"));
  assert.ok(!rootLayout.includes("ca-pub-7416698538862641"));
  assert.doesNotMatch(learningLayout, /adsbygoogle|pagead2[.]googlesyndication[.]com/i);
  assert.doesNotMatch(rootLayout, /PublicLearningAdSense|pagead2[.]googlesyndication[.]com|adsbygoogle/i);
  assert.doesNotMatch(portal, /LoginAdPlacement|NEXT_PUBLIC_ADSENSE_LOGIN_SLOT|adsbygoogle/i);
  assert.doesNotMatch(landing, /LandingPageAdPlacement|NEXT_PUBLIC_ADSENSE_LANDING_SLOT|adsbygoogle/i);
  assert.doesNotMatch(login, /LoginSponsorPlacement|BahaySuite|SPONSORED PARTNER|adsbygoogle/i);
  assert.ok(loginPrivacy.includes("does not load AdSense or display ads"));
  assert.match(rootLayout, /google-adsense-account/);
});

test("the UI regression tests run as part of build and the standard test suite", () => {
  const pkg = JSON.parse(read("package.json"));
  const releases = JSON.parse(read("src/data/releases.json"));
  assert.equal(pkg.version, releases[0].version);
  assert.ok(pkg.version.includes("-beta."));
  assert.ok(pkg.scripts.build.includes("npm run test:ui-layout"));
  assert.ok(pkg.scripts.test.includes("npm run test:ui-layout"));
  assert.equal(pkg.scripts["test:ui-layout"], "node --test tests/saga-ui-layout.test.cjs tests/portal-desktop-navigation.test.cjs");
});



test("desktop login layout reserves footer space and compacts vertical spacing without clipping", () => {
  const css = read("src/app/public-pages.css");
  assert.match(css, /@media \(min-width: 1024px\)/);
  assert.match(css, /body\.saga-app-body \.auth-shell\.auth-shell--split-layout\s*\{[^}]*min-height: calc\(100svh - 76px\)/s);
  assert.match(css, /\.auth-shell--split-layout \.auth-split-grid\s*\{[^}]*min-height: 0;/s);
  assert.match(css, /\.auth-shell--split-layout \.auth-login-column\s*\{[^}]*padding: clamp\(18px, 1\.8vw, 24px\)/s);
  assert.match(css, /@media \(min-width: 1024px\) and \(max-height: 760px\)/);
  assert.ok(css.includes("@media (max-width: 1023px)"), "Responsive stacked layout remains in place.");
  assert.ok(css.includes("min-height: 48px;"), "Standard sign-in controls keep comfortable touch sizing.");
});


test("SAGA Support Center documents current onboarding and the student account lifecycle for every audience", () => {
  const guides = read("src/components/PortalGuides.tsx");
  const docs = read("src/data/support-guides.ts");
  const supportPage = read("src/app/support/page.tsx");
  const footer = read("src/components/SiteFooter.tsx");
  const portal = read("src/components/Portal.tsx");

  assert.ok(supportPage.includes("SupportPageView"));
  assert.ok(!footer.includes('href="/support"'), "The global footer stays focused on policy and release links.");
  assert.ok(guides.includes('SAGA PORTAL SUPPORT'));
  assert.ok(guides.includes('canManageSchool &&'));
  assert.ok(portal.includes("canManageSchool={Boolean(user.isSchoolAdmin || user.isTenantManager)}"));
  assert.ok(portal.includes("isTenantManager={Boolean(user.isTenantManager)}"));
  assert.ok(guides.includes('isTenantManager && <button'));
  assert.ok(guides.includes('tab === "tenant-manager" && isTenantManager'));
  assert.ok(guides.includes('initialTab === "tenant-manager" && !isTenantManager'));
  assert.ok(docs.includes("export const tenantManagerManual"));
  for (const phrase of ["single-use SCHOOL_ADMIN invitation", "₱10,000,000.00", "5,000 seats", "charge the school automatically", "does not allocate partial payments", "seven and one days before"]) {
    assert.ok(docs.toLowerCase().includes(phrase.toLowerCase()), "Tenant manager guidance is missing: " + phrase);
  }

  for (const phrase of [
    "24 hours", "Create Portal Account", "Resend activation", "manual verification",
    "Forgot Password", "30 minutes", "fresh email OTP", "Remove from School",
    "Restore student", "class-only roster entry", "Student Directory"
  ]) {
    assert.ok(docs.toLowerCase().includes(phrase.toLowerCase()), "Support documentation is missing: " + phrase);
  }
  for (const label of ["Student Manual", "Faculty Manual", "School Administrator Manual", "FAQs"]) {
    assert.ok(guides.includes(label) || docs.includes(label), "Support Center is missing " + label);
  }
  assert.ok(guides.includes("packageJson.version"), "Support page should display the committed footer release version.");
});


test("mobile bottom navigation exposes only role-appropriate primary destinations and routes More to the existing drawer", () => {
  const nav = read("src/components/MobileBottomNavigation.tsx");
  const portal = read("src/components/Portal.tsx");
  assert.ok(portal.includes('import MobileBottomNavigation from "./MobileBottomNavigation";'));
  assert.ok(portal.includes("<MobileBottomNavigation"));
  assert.ok(portal.includes("activePage={tab}"));
  assert.ok(portal.includes("moreExpanded={isMobileMenuOpen}"));
  assert.ok(portal.includes("onOpenMore={() => {"));
  assert.ok(nav.includes('aria-label={isTeacher ? "Teacher mobile navigation" : "Student mobile navigation"}'));
  // Teacher destinations remain unchanged; student destinations now target LMS and grade records.
  assert.ok(nav.includes('{ label: "Classes", page: "classes", icon: "classes" }'));
  assert.ok(nav.includes('{ label: "Profile", page: "profile", icon: "profile" }'));
  assert.ok(nav.includes('{ label: "Learning", section: "learning", icon: "classes", badgeCount: activityBadgeCount }'));
  assert.ok(nav.includes("mobile-bottom-nav__badge"), "Student learning navigation exposes the pending-activity badge.");
  assert.ok(nav.includes('{ label: "Grades", section: "grades", icon: "grades" }'));
  assert.ok(nav.includes('{ label: "Chats", page: "chats", icon: "chats" }'));
  assert.ok(nav.includes('onNavigateSection(item.section)'));
  assert.ok(!nav.includes('{ label: "Updates", page: "announcements", icon: "updates" }'));
  assert.ok(!nav.includes('{ label: "Grades", page: "simulator", icon: "grades" }'));
  assert.ok(nav.includes('aria-controls="portal-primary-navigation"'));
  assert.ok(nav.includes('aria-expanded={moreExpanded}'));
  assert.ok(nav.includes('(!isTeacher && (activePage === "profile" || activePage === "my-submissions" || activePage === "announcements")) || (isTeacher && activePage === "submissions") || moreExpanded'));
  assert.ok(nav.includes('activePage === "my-submissions"'), "Student My submissions keeps the More drawer entry active.");
  assert.ok(nav.includes('aria-current={active ? (item.section ? "location" : "page") : undefined}'));
  assert.ok(nav.includes('onClick={onOpenMore}'));
  assert.ok(!nav.includes("teacher-summary"), "Separate teacher summary remains in More instead of navigating away from the portal shell.");
});

test("mobile bottom navigation is responsive, safe-area aware, theme aware and does not cover floating student or scorebook tools", () => {
  const css = read("src/app/ui-refactor.css");
  assert.ok(css.includes(".mobile-bottom-nav{display:none}"));
  assert.ok(css.includes("@media(max-width:767px)"));
  assert.ok(css.includes("position:fixed"));
  assert.ok(css.includes("grid-template-columns:repeat(5,minmax(0,1fr))"));
  assert.ok(css.includes("env(safe-area-inset-bottom,0px)"));
  assert.ok(css.includes("backdrop-filter:blur(18px)"));
  assert.ok(css.includes('.portal-layout[data-bs-theme="dark"] .mobile-bottom-nav'));
  assert.ok(css.includes('.portal-layout[data-saga-role="student"] .mobile-bottom-nav'));
  assert.ok(css.includes(".portal-layout .student-glass-dock-pill"));
  assert.ok(css.includes(".score-sheet-floating-scroll"));
  assert.ok(css.includes("prefers-reduced-motion:reduce"));
  assert.ok(css.includes(".portal-mobile-menu-toggle{display:none!important}"));
  assert.ok(css.includes(".portal-layout .content-wrap"));
});


test("mobile portal footer clears the fixed bottom navigation at the end of the page", () => {
  const css = read("src/app/ui-refactor.css");
  assert.match(css, /@media\(max-width:767px\)/);
  assert.match(css, /body\.saga-app-body:has\(\.portal-layout\)>\.saga-app-content\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*5/s);
  assert.match(css, /body\.saga-app-body:has\(\.portal-layout\)>\.saga-site-footer\s*\{[^}]*padding-bottom:\s*calc\(104px \+ env\(safe-area-inset-bottom,0px\)\)/s);
});


test("SAGA Platform Administration has a clear responsive hierarchy and section navigation while retaining role protection", () => {
  const admin = read("src/components/TenantManagement.tsx");
  const account = read("src/components/AccountMenu.tsx");
  const route = read("src/app/manage/page.tsx");
  const css = read("src/app/ui-refactor.css");

  assert.ok(admin.includes("tenant-admin-intro"));
  assert.ok(admin.includes("tenant-admin-eyebrow"));
  assert.ok(admin.includes("tenant-admin-title"));
  assert.ok(admin.includes('className="tenant-admin-nav"'));
  assert.ok(admin.includes('href="#tenant-school-directory"'));
  assert.ok(admin.includes('href="#tenant-selected-workspace"'));
  assert.ok(admin.includes('href="#tenant-accountability"'));
  assert.ok(admin.includes('id="tenant-accountability"'));
  assert.ok(admin.includes('role="Tenant manager"'));
  assert.ok(account.includes('"Tenant manager"'));
  assert.ok(route.includes("if (!user.isTenantManager) redirect"));

  assert.match(css, /\.tenant-admin-intro\s*\{/);
  assert.match(css, /\.tenant-admin-nav\s*\{/);
  assert.match(css, /\.tenant-admin-nav a:focus-visible/);
  assert.match(css, /@media\(max-width:680px\)/);
  assert.match(css, /data-bs-theme="dark"\] \.tenant-admin-nav a/);
  assert.ok(css.includes("prefers-reduced-motion:reduce"));
});


test("dashboard charts animate their data marks and honor reduced-motion preferences", () => {
  const portal = read("src/components/Portal.tsx");
  const activities = read("src/components/ClassActivities.tsx");
  const insights = read("src/components/student-portal/ClassInsightsPanel.tsx");
  const motion = read("src/app/motion.css");
  assert.match(portal, /saga-chart-pie/);
  assert.match(portal, /saga-chart-bar-fill/);
  assert.match(activities, /saga-chart-distribution-row/);
  assert.match(insights, /--saga-radial-target/);
  assert.match(motion, /@keyframes saga-chart-pie-reveal/);
  assert.match(motion, /@keyframes saga-chart-bar-grow/);
  assert.match(motion, /@keyframes saga-radial-fill/);
  assert.match(motion, /animation-timeline: view\(\)/);
  assert.match(motion, /prefers-reduced-motion: reduce[\s\S]*?saga-chart-pie/);
});



test("teacher Learning and grade insights provide accessible percentage breakdowns and assessment mix", () => {
  const portal = read("src/components/Portal.tsx");
  const css = read("src/app/globals.css");
  assert.equal((portal.match(/function OverviewBreakdownCard/g) || []).length, 1);
  assert.match(portal, /variant="stacked"/);
  assert.match(portal, /title="Assessment mix"/);
  assert.match(portal, /overviewData\.stats\.activities - overviewData\.stats\.tests/);
  assert.match(portal, /<strong>\{overviewData\.stats\.activities\}<\/strong>/);
  assert.doesNotMatch(portal, /overviewData\.stats\.activities \+ overviewData\.stats\.tests/);
  assert.ok(portal.includes('aria-label={`${title}. Total'));
  assert.match(css, /\.overview-breakdown-layout\{/);
  assert.match(css, /\.overview-breakdown-card\.is-stacked/);
  assert.match(css, /\.overview-stacked-track\{/);
  assert.match(css, /\.overview-donut-center\{/);
  assert.match(css, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:760px\)\{\.overview-chart-grid\{grid-template-columns:1fr\}/);
  assert.match(css, /data-bs-theme="dark"\] \.overview-donut-center/);
});

test("teacher overview shows five classes initially and scrolls to every remaining class", () => {
  const portal = read("src/components/Portal.tsx");
  const css = read("src/app/globals.css");
  assert.match(portal, /overviewData\.enrollment\]\.sort\(\(a,b\)=>b\.count-a\.count\)\.map/);
  assert.doesNotMatch(portal, /overviewData\.enrollment\]\.sort\([\s\S]{0,100}?\)\.slice\(0,\s*6\)/);
  assert.match(portal, /role="region" tabIndex=\{0\} aria-label=\{/);
  assert.match(portal, /overviewData\.enrollment\.length > 5/);
  assert.match(portal, /Scroll within this list to view all/);
  assert.match(css, /\.overview-enrollment-list\{[^}]*grid-auto-rows:32px;[^}]*max-height:212px;overflow-y:auto/);
  assert.match(css, /-webkit-overflow-scrolling:touch/);
  assert.match(css, /scrollbar-color:#b9c7d9 #edf2f8/);
});

test("LMS full-screen authoring studios portal above navigation and footer stacking contexts", () => {
  const portalLayer = read("src/components/lms/LmsPortalLayer.tsx");
  const quiz = read("src/components/lms/QuizBuilderWorkspace.tsx");
  const lesson = read("src/components/lms/LessonEditorWorkspace.tsx");
  const activity = read("src/components/lms/ActivityStudioWorkspace.tsx");
  const css = read("src/components/lms/lms-workspace.module.css");

  assert.ok(portalLayer.includes("createPortal(children, document.body)"));
  assert.ok(portalLayer.includes('body.style.overflow = "hidden"'));
  assert.ok(portalLayer.includes('root.style.overflow = "hidden"'));
  assert.ok(portalLayer.includes("appContent.inert = true"));
  assert.ok(portalLayer.includes("previousAppInert"));

  for (const [name, source] of [["Quiz", quiz], ["Lesson", lesson], ["Activity", activity]]) {
    assert.ok(source.includes('import { LmsPortalLayer } from "./LmsPortalLayer";'), name + " editor must use the shared portal layer.");
    assert.ok(source.includes("<LmsPortalLayer lockScroll>"), name + " editor and preview must use the shared portal layer.");
    assert.ok(source.includes("</LmsPortalLayer>"), name + " editor must close its portal layer.");
  }

  assert.match(css, /\.studioFullscreen\s*\{[^}]*position: fixed;[^}]*z-index: 1500;[^}]*width: 100%;/s);
  assert.match(css, /@media \(max-width: 900px\)[\s\S]*?\.lms-studio-grid\) \{ grid-template-columns: minmax\(0, 1fr\); \}/s);
});

test("private study notes use an accessible responsive dialog rather than an inline lesson card", () => {
  const notes = read("src/components/lms/LessonStudentNotes.tsx");
  const viewer = read("src/components/lms/LessonStudentViewer.tsx");
  const css = read("src/components/lms/lms-workspace.module.css");

  assert.ok(viewer.includes("<LessonStudentNotes key={lesson.id} lessonId={lesson.id} previewOnly={previewStudyNotes} />"));
  assert.ok(!viewer.includes("My private notes"));
  assert.ok(notes.includes('aria-haspopup="dialog"'));
  assert.ok(notes.includes("Preview only"));
  assert.ok(notes.includes("if (!open || previewOnly || loadedLessonIdRef.current === lessonId) return;"));
  assert.ok(notes.includes('role="dialog"'));
  assert.ok(notes.includes('aria-modal="true"'));
  assert.ok(notes.includes("event.key === \"Escape\""));
  assert.ok(css.includes(".notesOverlay"));
  assert.ok(css.includes(".notesDialog"));
  assert.ok(css.includes("env(safe-area-inset-bottom, 0px)"));
});
