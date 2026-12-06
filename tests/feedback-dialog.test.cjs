const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const root = process.cwd();
function source(path) {
  return readFileSync(join(root, path), "utf8");
}

test("feedback dialog renders in a separate accessible window above the application", () => {
  const dialog = source("src/components/FeedbackDialog.tsx");
  assert.match(dialog, /createPortal\([\s\S]*document\.body/);
  assert.match(dialog, /aria-modal="true"/);
  assert.match(dialog, /role=\{variant === "error" \|\| variant === "warning" \? "alertdialog" : "dialog"\}/);
  assert.match(dialog, /document\.body\.style\.overflow = "hidden"/);
  assert.match(dialog, /event\.key === "Escape"/);
  assert.match(dialog, /event\.key !== "Tab"/);
  assert.match(dialog, /dismissLabel = "Got it"/);
  assert.match(dialog, /This message will stay on screen until you close it/);
});

test("portal notifications are rendered once globally and are not auto-dismissed", () => {
  const portal = source("src/components/Portal.tsx");
  assert.match(portal, /<FeedbackDialog open=\{Boolean\(err \|\| gradeHistoryError \|\| activeStudentGradeError \|\| notice\)\}/);
  assert.doesNotMatch(portal, /portal-toast-stack/);
  assert.doesNotMatch(portal, /setNotice\("+"\); setErr\("+"\); \}, err \? 20000 : 5500/);
  assert.match(portal, /Review affected section/);
  assert.match(portal, /gradeHistoryError \|\| activeStudentGradeError/);
  assert.match(portal, /Retry grade history/);
  assert.match(portal, /Retry loading details/);
  assert.doesNotMatch(portal, /student-detail-error" role="alert/);
});

test("primary SAGA workflows use the shared feedback dialog for errors or action results", () => {
  const paths = [
    "src/app/login/page.tsx",
    "src/app/register/page.tsx",
    "src/app/forgot-password/page.tsx",
    "src/app/reset-password/page.tsx",
    "src/app/quick-check/page.tsx",
    "src/components/ChangeEmailForm.tsx",
    "src/components/AccountMenu.tsx",
    "src/components/ActualDemoEntry.tsx",
    "src/components/GoogleChatClassInbox.tsx",
    "src/components/AcademicAssistant.tsx",
    "src/components/GoogleChatControls.tsx",
    "src/components/StudentR2Uploader.tsx",
    "src/components/SagaAnnouncements.tsx",
    "src/components/ClassActivities.tsx",
    "src/components/SchoolAdminManagement.tsx",
    "src/components/StudentClassEnrollment.tsx",
    "src/components/ClassRosterEnrollmentTools.tsx",
    "src/components/TenantRoster.tsx",
    "src/components/TenantManagement.tsx",
    "src/components/SchoolSelect.tsx",
    "src/components/PhilippineHolidayCalendar.tsx",
    "src/components/DemoClassChats.tsx",
    "src/components/DemoWorkspace.tsx",
    "src/components/GradeVisibilityManager.tsx"
  ];

  for (const path of paths) {
    assert.match(source(path), /FeedbackDialog/, path + " should use the global feedback dialog");
  }
});

test("feedback dialog styling supports mobile, dark mode, and reduced motion", () => {
  const css = source("src/app/globals.css");
  assert.match(css, /\.saga-feedback-overlay\{position:fixed!important/);
  assert.match(css, /z-index:30000!important/);
  assert.match(css, /@media\(max-width:560px\)\{\.saga-feedback-overlay/);
  assert.match(css, /body:has\(\.portal-layout\[data-bs-theme="dark"\]\) \.saga-feedback-window/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});
