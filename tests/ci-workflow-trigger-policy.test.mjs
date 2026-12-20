import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = relative => readFileSync(new URL(relative, import.meta.url), "utf8");

test("Google Chat and Drive integration validation uses integration-specific PR paths", () => {
  const workflow = read("../.github/workflows/google-chat-integration.yml");
  const pullRequest = workflow.match(/  pull_request:\n([\s\S]*?)(?=\n  push:)/)?.[1];

  assert.ok(pullRequest, "the integration workflow must retain a pull_request trigger");
  assert.match(pullRequest, /\n    paths:/);
  assert.match(pullRequest, /src\/lib\/google-chat/);
  assert.match(pullRequest, /src\/lib\/google-drive/);
  assert.match(pullRequest, /prisma\/migrations\/\*google_chat\*/);
  assert.doesNotMatch(pullRequest, /prisma\/schema\.prisma/);
  assert.doesNotMatch(pullRequest, /prisma\/migrations\/\*\*/);
  assert.doesNotMatch(pullRequest, /package(?:-lock)?\.json/);
  assert.doesNotMatch(pullRequest, /src\/app\/(?:privacy|terms)\/page\.tsx/);
});

test("class messenger validation is not triggered by unrelated schema or package changes", () => {
  const workflow = read("../.github/workflows/class-messenger-validation.yml");
  const pullRequest = workflow.match(/  pull_request:\n([\s\S]*?)(?=\n  push:)/)?.[1];

  assert.ok(pullRequest, "the class-messenger workflow must retain a pull_request trigger");
  assert.match(pullRequest, /\n    paths:/);
  assert.match(pullRequest, /src\/app\/api\/class-chats/);
  assert.match(pullRequest, /tests\/class-messenger/);
  assert.doesNotMatch(pullRequest, /prisma\/schema\.prisma/);
  assert.doesNotMatch(pullRequest, /prisma\/migrations\/\*\*/);
  assert.doesNotMatch(pullRequest, /package(?:-lock)?\.json/);
  assert.doesNotMatch(pullRequest, /\.github\/workflows\/class-messenger-validation\.yml/);
});

test("shared Prisma changes are handled by the generic database validation workflow", () => {
  const workflow = read("../.github/workflows/database-schema-validation.yml");

  assert.match(workflow, /prisma\/schema\.prisma/);
  assert.match(workflow, /prisma\/migrations\/\*\*/);
  assert.match(workflow, /npm run test:school-announcements-migration/);
  assert.match(workflow, /npm run test:tenant-migration/);
  assert.doesNotMatch(workflow, /test:google-chat/);
});

test("the application regression workflow owns the Python ISO workbook tests", () => {
  const workflow = read("../.github/workflows/learning-workspace-regression.yml");

  assert.match(workflow, /name: SAGA application regression/);
  assert.match(workflow, /python -m unittest discover -s tests -p "test_fcu_iso_export\.py"/);
  assert.match(workflow, /requirements\.txt/);
});
