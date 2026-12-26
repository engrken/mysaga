import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync(new URL("../src/app/api/teacher/subjects/route.ts", import.meta.url), "utf8");

test("teacher subject list reads through the verified teacher principal context", () => {
  assert.ok(route.includes("withSchoolPrincipalContextTransaction(principalForTeacher(teacher)"));
  assert.ok(route.includes("transaction.subject.findMany"));
  assert.ok(!route.includes("prisma."));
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

const subjectDetailRoute = readFileSync(new URL("../src/app/api/teacher/subjects/[subjectId]/route.ts", import.meta.url), "utf8");

test("teacher Subject detail GET reads the owned Subject and Student Directory through one verified principal transaction", () => {
  const getStart = subjectDetailRoute.indexOf("export async function GET");
  const getEnd = subjectDetailRoute.indexOf("\nconst categoryValuesSchema", getStart);
  assert.ok(getStart >= 0 && getEnd > getStart);
  const get = subjectDetailRoute.slice(getStart, getEnd);
  const helperStart = subjectDetailRoute.indexOf("async function ownedSubjectForRead");
  const helperEnd = subjectDetailRoute.indexOf("\nasync function ownedSubjectForMutation", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = subjectDetailRoute.slice(helperStart, helperEnd);
  assert.ok(get.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(get.includes("ownedSubjectForRead(tx, subjectId"));
  assert.ok(get.includes("tx.studentDirectory.findMany"));
  assert.ok(get.includes("schoolId: subject.schoolId"));
  assert.ok(get.includes("SchoolPrincipalContextError"));
  assert.ok(!get.includes("prisma."));
  assert.ok(helper.includes("tx.subject.findFirst"));
  assert.ok(helper.includes("teacherId, schoolId"));
  assert.ok(!helper.includes("prisma."));
});

test("teacher Subject identity and schedule updates use one principal-scoped transaction", () => {
  const patchStart = subjectDetailRoute.indexOf("export async function PATCH");
  const updateStart = subjectDetailRoute.indexOf('if ("updateSubject" in input)', patchStart);
  const updateEnd = subjectDetailRoute.indexOf("const subject = await ownedSubjectForMutation", updateStart);
  assert.ok(patchStart >= 0 && updateStart > patchStart && updateEnd > updateStart);
  const update = subjectDetailRoute.slice(updateStart, updateEnd);
  assert.ok(update.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(update.includes("lockSubjectAndReadGradeStatus(tx, subjectId"));
  assert.ok(update.includes("tx.subject.findFirst"));
  assert.ok(update.includes("tx.subject.update"));
  assert.ok(update.includes("tx.auditEvent.create"));
  assert.ok(!update.includes("prisma."));
});
