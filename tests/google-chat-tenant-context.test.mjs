import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("Google Chat OAuth and token refresh bind database access to the signed teacher principal", () => {
  const service = read("src/lib/google-chat.ts");
  assert.doesNotMatch(service, /\bprisma\./);
  assert.doesNotMatch(service, /from ["']@\/lib\/prisma["']/);
  assert.match(service, /verifyGoogleOAuthState\(state\)/);
  assert.match(service, /googleChatTeacherPrincipal\(\{\s*teacherId: payload\.uid as string,\s*schoolId: payload\.sid as string/);
  assert.match(service, /tx\.user\.findFirst/);
  assert.match(service, /tx\.googleChatConnection\.findUnique/);
  assert.match(service, /tx\.googleChatSpace\.count/);
  assert.match(service, /tx\.googleChatConnection\.upsert/);
  assert.match(service, /tx\.googleChatConnection\.updateMany/);
  assert.match(service, /where:\s*\{\s*id: connection\.id,\s*schoolId: connection\.schoolId,\s*teacherId: connection\.teacherId/);
  assert.match(service, /updated\.count !== 1/);

  const tokenExchange = service.indexOf('fetch("https://oauth2.googleapis.com/token"');
  const identityFetch = service.indexOf('fetch("https://openidconnect.googleapis.com/v1/userinfo"');
  const persistence = service.indexOf("tx.googleChatConnection.upsert");
  assert.ok(tokenExchange > 0 && identityFetch > tokenExchange);
  assert.ok(persistence > identityFetch, "Google OAuth exchange/userinfo calls must complete before persistence transaction");
});

test("Google Chat Space reconciliation and enrollment invitation sync use teacher-owned transactions", () => {
  const service = read("src/lib/google-chat.ts");
  assert.match(service, /export async function getLiveGoogleChatSpace/);
  assert.match(service, /tx\.googleChatSpace\.deleteMany/);
  assert.match(service, /tx\.googleChatMembershipSync\.updateMany/);
  assert.match(service, /export async function syncGoogleChatEnrollment\(enrollmentId: string, schoolId: string, teacherId: string\)/);
  assert.match(service, /subject: \{ schoolId, teacherId, googleChatSpace: \{ isNot: null \} \}/);
  assert.match(service, /student: \{ is: \{ schoolId, role: "STUDENT", emailVerifiedAt: \{ not: null \}, disabledAt: null \} \}/);
  assert.match(service, /tx\.googleChatConnection\.findUnique/);
  assert.match(service, /tx\.googleChatMembershipSync\.findFirst/);
  assert.match(service, /tx\.googleChatMembershipSync\.create/);
  assert.match(service, /tx\.googleChatMembershipSync\.update/);
  assert.match(service, /prepared\.syncId/);
  assert.match(service, /prepared\.subjectId/);

  const syncStart = service.indexOf("export async function syncGoogleChatEnrollment");
  const prepared = service.indexOf("const prepared = await withSchoolPrincipalContextTransaction", syncStart);
  const invite = service.indexOf("googleChatRequest<{ name?: string; state?: string }>", prepared);
  const save = service.indexOf("const save =", prepared);
  assert.ok(prepared > syncStart && invite > prepared && save > invite);
  assert.match(service, /updateMany\(\{\s*where: \{\s*id: prepared\.syncId,\s*schoolId,\s*subjectId: prepared\.subjectId,\s*enrollmentId/);
});

test("Google Chat member removal and class roster cleanup use exact owner and membership scope", () => {
  const service = read("src/lib/google-chat.ts");
  assert.match(service, /export async function removeGoogleChatEnrollment\(enrollmentId: string, schoolId: string, teacherId: string\)/);
  assert.match(service, /subject: \{ schoolId, teacherId \}/);
  assert.match(service, /tx\.googleChatMembershipSync\.findFirst/);
  assert.match(service, /export async function removeGoogleChatSubjectMembers\(subjectId: string, schoolId: string, teacherId: string\)/);
  assert.match(service, /tx\.googleChatMembershipSync\.findMany/);
  assert.match(service, /status: \{ not: "REMOVED" \}/);
  assert.match(service, /removeGoogleChatEnrollment\(record\.enrollmentId, schoolId, teacherId\)/);
  assert.doesNotMatch(service, /\bprisma\./);
});

test("Google Chat provisioning and student retries use separate teacher/student principals", () => {
  const service = read("src/lib/google-chat-provisioning.ts");
  assert.doesNotMatch(service, /\bprisma\./);
  assert.match(service, /teacherPrincipal\(schoolId, teacherId\)/);
  assert.match(service, /tx\.subject\.findFirst/);
  assert.match(service, /tx\.enrollment\.count/);
  assert.match(service, /tx\.enrollment\.findMany/);
  assert.match(service, /syncGoogleChatEnrollment\(item\.id, schoolId, teacherId\)/);
  assert.match(service, /tx\.googleChatConnection\.findUnique/);
  assert.match(service, /tx\.googleChatSpace\.create/);
  assert.match(service, /withSchoolPrincipalContextTransaction\(\s*\{\s*id: input\.studentId,\s*schoolId: input\.schoolId,\s*role: "STUDENT" as const\s*\}/);
  assert.match(service, /subject: \{ select: \{ teacherId: true \} \}/);
  assert.match(service, /syncGoogleChatEnrollment\(item\.id, input\.schoolId, item\.subject\.teacherId\)/);

  const provisionStart = service.indexOf("export async function provisionGoogleChatSpaceForSubject");
  const providerCreate = service.indexOf('googleChatRequest<ChatSpace>(token, "spaces"', provisionStart);
  const persistCreate = service.indexOf("tx.googleChatSpace.create", provisionStart);
  assert.ok(providerCreate > provisionStart && persistCreate > providerCreate, "Google Space creation must happen before a new owner-checked persistence transaction");
});

test("teacher Space status and manual roster-sync routes use principal transactions", () => {
  const space = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const sync = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  for (const route of [space, sync]) {
    assert.doesNotMatch(route, /\bprisma\./);
    assert.match(route, /withSchoolPrincipalContextTransaction/);
  }
  assert.match(space, /tx\.subject\.findFirst/);
  assert.match(space, /tx\.googleChatConnection\.findUnique/);
  assert.match(space, /tx\.googleChatSpace\.deleteMany/);
  assert.match(space, /tx\.googleChatMembershipSync\.updateMany/);
  assert.match(space, /tx\.googleChatSpace\.create/);
  assert.match(space, /syncGoogleChatSubjectRoster\(subjectId, teacher\.schoolId, teacher\.id\)/);
  assert.match(sync, /tx\.subject\.findFirst/);
  assert.match(sync, /tx\.googleChatConnection\.findUnique/);
  assert.match(sync, /tx\.enrollment\.findMany/);
  assert.match(sync, /tx\.enrollment\.count/);
  assert.match(sync, /syncGoogleChatEnrollment\(enrollment\.id, teacher\.schoolId, teacher\.id\)/);

  const provider = space.indexOf("googleChatRequest<ChatSpace>");
  const persist = space.indexOf("tx.googleChatSpace.create");
  assert.ok(provider > 0 && persist > provider);
});

test("all Google Chat roster sync callers pass the exact owning teacher ID", () => {
  const checks = [
    ["src/app/api/student/classes/route.ts", /syncGoogleChatEnrollment\(result\.enrollmentId, student\.schoolId, subject\.teacherId\)/],
    ["src/app/api/auth/register/route.ts", /syncGoogleChatEnrollment\(enrollment\.id, user\.schoolId, enrollment\.subject\.teacherId\)/],
    ["src/app/api/auth/register/route.ts", /syncGoogleChatEnrollment\(result\.enrollmentId, user\.schoolId, invitedSubject\.teacherId\)/],
    ["src/app/api/auth/class-invitation/join/route.ts", /syncGoogleChatEnrollment\(joined\.enrollment\.enrollmentId, joined\.verified\.schoolId, joined\.teacherId\)/],
    ["src/lib/google-auth.ts", /syncGoogleChatEnrollment\(completed\.enrollmentId, schoolId, completed\.teacherId\)/],
    ["src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts", /syncGoogleChatEnrollment\(enrollment\.id, teacher\.schoolId, teacher\.id\)/],
    ["src/app/api/teacher/subjects/[subjectId]/route.ts", /removeGoogleChatSubjectMembers\(subjectId, teacher\.schoolId, teacher\.id\)/]
  ];
  for (const [file, pattern] of checks) assert.match(read(file), pattern, file);
});
