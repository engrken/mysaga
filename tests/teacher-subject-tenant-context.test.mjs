import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync(new URL("../src/app/api/teacher/subjects/route.ts", import.meta.url), "utf8");

test("teacher subject list reads through the session-generation principal context", () => {
  assert.ok(route.includes("withSchoolPrincipalContextTransaction(principalForTeacher(teacher)"));
  assert.ok(route.includes("transaction.subject.findMany"));
  assert.ok(!route.includes("prisma."));
  assert.ok(route.includes("sessionVersion: teacher.sessionVersion"));
});

test("subject creation keeps class identity, quota, nested grade bands and audit in one transaction", () => {
  const transactionStart = route.indexOf("const result = await withSchoolPrincipalContextTransaction");
  const providerStart = route.indexOf("googleChatProvisioning = await provisionGoogleChatSpaceForSubject(");
  const createStart = route.indexOf("transaction.subject.create");
  const auditStart = route.indexOf("transaction.auditEvent.create");
  assert.ok(transactionStart >= 0 && createStart > transactionStart);
  assert.ok(auditStart > createStart);
  assert.ok(providerStart > auditStart);
  assert.ok(route.includes("transaction.school.findUnique"));
  assert.ok(route.includes("transaction.subject.count"));
  assert.ok(route.includes("gradeBands: {"));
  assert.ok(!route.includes("prisma.subject.create"));
});

test("bulk grade visibility verifies ownership and commits updates plus audits in the principal transaction", () => {
  const patchStart = route.indexOf("export async function PATCH");
  const patch = route.slice(patchStart);
  assert.ok(patch.includes("withSchoolPrincipalContextTransaction(principalForTeacher(teacher)"));
  assert.ok(patch.includes("transaction.subject.findMany"));
  assert.ok(patch.includes("transaction.subject.updateMany"));
  assert.ok(patch.includes("transaction.auditEvent.createMany"));
  assert.ok(!patch.includes("prisma."));
});
