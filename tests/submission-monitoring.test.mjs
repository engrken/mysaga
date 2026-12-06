import assert from "node:assert/strict";
import testCase from "node:test";
import { deriveSubmissionStatus, submissionStatusLabel } from "../src/lib/submission-monitoring.ts";
import { readFileSync } from "node:fs";

testCase("new assignments and quiz attempts await review", () => {
  assert.equal(deriveSubmissionStatus({ revision: 1 }), "AWAITING_REVIEW");
});
testCase("ungraded revised work is marked resubmitted", () => {
  assert.equal(deriveSubmissionStatus({ revision: 2 }), "RESUBMITTED");
});
testCase("graded work remains graded even when it has earlier revisions", () => {
  assert.equal(deriveSubmissionStatus({ revision: 3, graded: true }), "GRADED");
});
testCase("closed learning items take precedence over grade or revision", () => {
  assert.equal(deriveSubmissionStatus({ closed: true, graded: true, revision: 2 }), "CLOSED");
});
testCase("teacher-facing status labels are explicit", () => {
  assert.equal(submissionStatusLabel("AWAITING_REVIEW"), "Awaiting review");
  assert.equal(submissionStatusLabel("GRADED"), "Graded");
  assert.equal(submissionStatusLabel("RESUBMITTED"), "Resubmitted");
  assert.equal(submissionStatusLabel("CLOSED"), "Closed");
});

testCase("mobile navigation accepts every portal page, including Submission Monitoring", () => {
  const navigation = readFileSync(new URL("../src/components/MobileBottomNavigation.tsx", import.meta.url), "utf8");
  const portal = readFileSync(new URL("../src/components/Portal.tsx", import.meta.url), "utf8");
  assert.match(navigation, /type PortalPage = [^;]*"submissions"/);
  assert.ok(portal.includes('activePage={tab}'));
});
