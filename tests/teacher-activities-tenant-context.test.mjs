import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../src/app/api/teacher/activities/route.ts", import.meta.url), "utf8");

test("teacher Activities GET executes every database read in one verified school-principal transaction", () => {
  const start = source.indexOf("export async function GET(request: Request)");
  const end = source.indexOf("\nexport async function POST(request: Request)", start);
  assert.ok(start >= 0 && end > start);
  const get = source.slice(start, end);
  assert.equal((get.match(/withSchoolPrincipalContextTransaction/g) ?? []).length, 1);
  assert.ok(get.includes("SchoolPrincipalContextError"));
  assert.match(get, /tx\.activitySubmission\.findMany/);
  assert.match(get, /tx\.subject\.findFirst/);
  assert.match(get, /tx\.classActivity\.findMany/);
  assert.match(get, /tx\.quizAttempt\.findMany/);
  assert.match(get, /tx\.enrollment\.findMany/);
  assert.match(get, /tx\.bankQuestion\.findMany/);
  assert.match(get, /tx\.bankQuestion\.groupBy/);
  assert.match(get, /tx\.score\.groupBy/);
  assert.doesNotMatch(get, /\bprisma\./);
});

test("teacher Activities GET keeps parent and child reads teacher/school scoped", () => {
  const start = source.indexOf("export async function GET(request: Request)");
  const end = source.indexOf("\nexport async function POST(request: Request)", start);
  const get = source.slice(start, end);
  assert.match(get, /const subjectScope = \{ teacherId: teacher\.id, schoolId: teacher\.schoolId \}/);
  assert.match(get, /where: \{ id: subjectId, \.\.\.subjectScope \}/);
  assert.match(get, /where: \{ id: activityId, subjectId, kind: "QUIZ", subject: subjectScope \}/);
  assert.match(get, /where: \{ teacherId: teacher\.id/);
});

test("teacher Activities POST and DELETE database operations use principal transactions", () => {
  const postStart = source.indexOf("export async function POST(request: Request)");
  const deleteStart = source.indexOf("export async function DELETE(request: Request)", postStart);
  assert.ok(postStart >= 0 && deleteStart > postStart);
  const post = source.slice(postStart, deleteStart);
  const deleteRoute = source.slice(deleteStart);
  assert.doesNotMatch(post, /\bprisma\./);
  assert.doesNotMatch(deleteRoute, /\bprisma\./);
  assert.ok(post.includes("withSchoolPrincipalContextTransaction(principal"));
  assert.ok(deleteRoute.includes("withSchoolPrincipalContextTransaction(principal"));
  assert.ok(post.includes("verifyClassActivityAttachments"));
  assert.ok(post.includes("tx.bankQuestion.updateMany"));
  assert.ok(post.includes("tx.bankQuestion.create"));
  assert.ok(post.includes("tx.classActivity.findFirst"));
  assert.ok(post.includes("tx.googleDriveConnection.findUnique"));
  assert.ok(deleteRoute.includes("tx.classActivity.findFirst"));
  assert.ok(deleteRoute.includes("tx.classActivity.delete"));
});

test("teacher Activities provider calls stay outside the principal database transaction", () => {
  const postStart = source.indexOf("export async function POST(request: Request)");
  const deleteStart = source.indexOf("export async function DELETE(request: Request)", postStart);
  const post = source.slice(postStart, deleteStart);
  const transactionEnd = post.indexOf("\n  });\n\n  // A saved edit returns");
  assert.ok(transactionEnd > 0);
  assert.ok(post.indexOf("reconcileGoogleDrivePermissionEntitlements") > transactionEnd);
  assert.ok(post.indexOf("grantClassMaterialDriveAccess") > transactionEnd);
  assert.ok(post.indexOf("DeleteObjectCommand") > transactionEnd);
  const verifierStart = source.indexOf("async function verifyClassActivityAttachments");
  const verifierEnd = source.indexOf("\nexport async function GET", verifierStart);
  const verifier = source.slice(verifierStart, verifierEnd);
  assert.ok(verifier.includes("withSchoolPrincipalContextTransaction(principal"));
  assert.ok(verifier.includes("getGoogleDriveFile"));
});
