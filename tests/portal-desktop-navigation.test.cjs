const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("desktop Portal shell exposes the role-aware navigation groups and tenant-scoped destinations", () => {
  const navigation = read("src/components/PortalDesktopNavigation.tsx");
  const portal = read("src/components/Portal.tsx");

  for (const label of [
    "Workspace", "My Classes", "Submissions", "Teacher Summary",
    "Communication", "Portal Chat", "School Announcements",
    "Google Chat", "Administration", "Tenant Management", "Help &amp; Guides"
  ]) {
    assert.ok(navigation.includes(label), "Missing desktop navigation label: " + label);
  }

  assert.ok(navigation.includes('const teacherSummaryHref = "/" + encodeURIComponent(school.slug) + "/teacher-summary"'));
  assert.ok(navigation.includes('onNavigate("submissions")'));
  assert.ok(navigation.includes('activePage === "classes" && activeClassId'), "The class-scoped Virtual Assistant shortcut must remain available to teachers.");
  assert.ok(navigation.includes('academic-assistant?class=${encodeURIComponent(activeClassId)}'));
  assert.ok(navigation.includes('aria-label="Virtual Assistant"'));
  assert.ok(navigation.includes('onNavigate("chats")'));
  assert.ok(navigation.includes('onNavigate("school-announcements")'));
  assert.ok(navigation.includes('href="/manage"'));
  assert.ok(navigation.includes('href="/learn"'));
  assert.ok(navigation.includes('href="https://chat.google.com/" target="_blank" rel="noopener noreferrer"'));
  assert.ok(navigation.includes('onNavigate("google-chat")'), "The in-app Google Chat management route must remain reachable.");
  assert.ok(navigation.includes('data-tooltip={isTeacher ? "Manage Spaces" : "Class Space Links"}'));
  assert.ok(navigation.includes('portal-sidebar-sub-action-label'));
  assert.ok(navigation.includes('isTeacher && (isTenantManager || isSchoolAdmin)'), "Administration must remain permission-gated.");
  assert.ok(navigation.includes('!isDemo'), "Live communication navigation must remain hidden for demo accounts.");
  assert.ok(portal.includes("<PortalDesktopNavigation"));
  assert.ok(portal.includes('navigatePage(page)'));
});

test("desktop sidebar persistence, collapsed tooltips, class flyout and active states are accessible", () => {
  const navigation = read("src/components/PortalDesktopNavigation.tsx");

  assert.ok(navigation.includes('localStorage.getItem("saga-desktop-sidebar-collapsed")'));
  assert.ok(navigation.includes('localStorage.setItem("saga-desktop-sidebar-collapsed"'));
  assert.ok(navigation.includes("useLayoutEffect"), "Persisted collapse state must be restored before paint.");
  assert.ok(navigation.includes('data-tooltip="My Classes"'));
  assert.ok(navigation.includes('aria-expanded={classesOpen}'));
  assert.ok(navigation.includes('aria-current={classPageActive ? "page" : undefined}'));
  assert.ok(navigation.includes('event.key === "Escape"'));
  assert.ok(navigation.includes('classesTriggerRef.current?.focus()'));
  assert.ok(navigation.includes('aria-current={activePage === "chats" ? "page" : undefined}'));
  assert.ok(navigation.includes('aria-current={activePage === "school-announcements" ? "page" : undefined}'));
});

test("desktop utility bar constrains long profile names and keeps dropdown layering", () => {
  const portal = read("src/components/Portal.tsx");
  const account = read("src/components/AccountMenu.tsx");
  const css = read("src/app/globals.css");

  assert.ok(portal.includes('className="portal-desktop-utility"'));
  assert.ok(portal.includes("<AccountMenu compact"));
  assert.ok(account.includes('title={fullName}'));
  assert.ok(account.includes('compact?: boolean'));
  assert.match(css, /\.portal-desktop-utility\s*\{[\s\S]*?height:60px/s);
  assert.match(css, /\.account-menu-trigger\.is-compact \.account-menu-trigger-copy\{[^}]*max-width:180px/s);
  assert.match(css, /\.account-menu-shell\{z-index:130\}/);
  assert.match(css, /\.portal-layout\s*>\s*\.main-area\{[\s\S]*?min-width:0/s);
});

test("desktop KPI cards wrap cleanly beside the expanded sidebar and mobile/tablet drawer remains available below 1024px", () => {
  const css = read("src/app/globals.css");

  assert.ok(css.includes("@media(min-width:1024px)"));
  assert.ok(css.includes("flex:0 0 252px"));
  assert.ok(css.includes("flex-basis:72px"));
  assert.ok(css.includes("repeat(auto-fit,minmax(min(100%,164px),1fr))"));
  assert.ok(css.includes("@media(max-width:1023px){"));
  assert.ok(css.includes(".portal-mobile-menu-overlay.is-open"));
  assert.ok(css.includes(".portal-mobile-navigation[data-mobile-open=\"true\"] .portal-top-links"));
  assert.ok(css.includes(".portal-desktop-sidebar.is-collapsed .portal-sidebar-classes-panel"));
  assert.ok(css.includes(".portal-desktop-sidebar.is-collapsed .portal-sidebar-sub-action[data-tooltip]::after"));
  assert.ok(css.includes("overflow:visible"));
});
