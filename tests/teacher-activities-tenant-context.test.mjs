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

test("teacher Activities POST and provider verification remain outside the read-only GET tranche", () => {
  const start = source.indexOf("export async function POST(request: Request)");
  assert.ok(start >= 0);
  const post = source.slice(start);
  assert.match(post, /verifyClassActivityAttachments/);
  assert.match(post, /prisma\.\$transaction/);
});
