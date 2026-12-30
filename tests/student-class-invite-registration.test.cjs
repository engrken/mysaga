const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const read = relative => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");
test("public invitation preview resolves the hashed invitation through a read-only exact-scope helper", () => {
 const route=read("src/app/api/auth/class-invitation/route.ts");
 const context=read("src/lib/tenant-context.ts");
 assert.match(route,/normalizeClassJoinCode/); assert.match(route,/hashClassJoinCode/);
 assert.match(route,/const subject = await findPublicClassInvitation\(digest\)/);
 assert.match(route,/if \(!subject \|\| !subject\.school\.isActive\)/);
 assert.match(route,/class: \{ code: subject\.code, title: subject\.title \}/);
 assert.match(route,/school: \{ id: subject\.school\.id, name: subject\.school\.name \}/);
 assert.match(route,/Cache-Control.*private, no-store/);
 assert.doesNotMatch(route,/prisma\.subject\.(findFirst|findUnique)|enrollment\.findMany|studentDirectory|fullName/);

 const helperStart=context.indexOf("export async function findPublicClassInvitation(");
 const helperEnd=context.indexOf("export async function findPublicClassInvitationStudent(",helperStart);
 assert.ok(helperStart >= 0 && helperEnd > helperStart);
 const helper=context.slice(helperStart,helperEnd);
 assert.match(helper,/SET TRANSACTION READ ONLY/);
 assert.match(helper,/TENANT_CONTEXT_SETTING_NAMES\.publicClassInvitationHash/);
 assert.match(helper,/joinCodeHash: normalizedHash/);
 assert.match(helper,/joinCodeExpiresAt: \{ gt: new Date\(\) \}/);
 assert.match(helper,/gradeStatus: "DRAFT"/);
});
test("registration binds the class code hash to email verification and rechecks tenant and enrollment conditions", () => {
 const route=read("src/app/api/auth/register/route.ts");
 assert.match(route,/classInviteCode: z\.string\(\)\.trim\(\)\.max\(32\)\.optional\(\)/);
 assert.match(route,/const classInviteHash = normalizedClassInviteCode \? hashClassJoinCode\(normalizedClassInviteCode\) : ""/);
 assert.match(route,/invitation\?\.tokenHash \|\| "", classInviteHash/);
 assert.match(route,/schoolId: user\.schoolId/); assert.match(route,/joinCodeExpiresAt: \{ gt: new Date\(\) \}/);
 assert.match(route,/gradeStatus: "DRAFT"/); assert.match(route,/enrollVerifiedStudent\(invitedSubject\.id, user\.schoolId, user, user\.id, classInviteHash\)/);
 assert.match(route,/classEnrollmentError\(error\)\.error/); assert.match(route,/classInviteMessage/);
 assert.match(route,/studentDirectory\.findUnique/); assert.match(route,/studentProfile\.email\.toLowerCase\(\) !== normalizedEmail/);
});
test("student registration preserves invitation state and never treats the invitation as directory approval", () => {
 const page=read("src/app/register/page.tsx");
 assert.match(page,/params\.get\("classInvite"\)/); assert.match(page,/saga:pending-class-invite/);
 assert.match(page,/fetch\("\/api\/auth\/class-invitation"/); assert.match(page,/classInviteStatus === "matched"/);
 assert.match(page,/classInviteCode: role === "STUDENT"/); assert.match(page,/studentDirectoryLookup === "matched"/);
 assert.match(page,/StudentDirectoryRequestForm/); assert.match(page,/Continue to SAGA Portal/);
});
test("teachers can share a prefilled student registration link without replacing the reusable class code", () => {
 const component=read("src/components/ClassRosterEnrollmentTools.tsx");
 assert.match(component,/Copy registration link/); assert.match(component,/\/register\?classInvite=/); assert.match(component,/Copy code/);
});

test("student portal invitation enrollment revalidates the hashed code and account generation in one transaction", () => {
 const route=read("src/app/api/student/classes/route.ts");
 assert.match(route,/withSchoolPrincipalContextTransaction\(\{/);
 assert.match(route,/sessionVersion: student\.sessionVersion/);
 assert.match(route,/const subject = await tx\.subject\.findFirst\(/);
 assert.match(route,/joinCodeHash: hash, joinCodeExpiresAt: \{ gt: new Date\(\) \}, gradeStatus: "DRAFT"/);
 assert.match(route,/const verified = await tx\.user\.findFirst\(/);
 assert.match(route,/sessionVersion: student\.sessionVersion/);
 assert.match(route,/enrollVerifiedStudentInTransaction\(\s*tx, subject\.id, student\.schoolId, verified, student\.id, hash\s*\)/);
 assert.doesNotMatch(route,/enrollVerifiedStudent\(subject\.id/);

 const enrollment=read("src/lib/class-enrollment.ts");
 const start=enrollment.indexOf("export async function enrollVerifiedStudentInTransaction(");
 const end=enrollment.indexOf("export async function enrollVerifiedStudent(",start);
 assert.ok(start >= 0 && end > start);
 const helper=enrollment.slice(start,end);
 assert.match(helper,/tx\.subject\.findFirst\(/);
 assert.match(helper,/requiredJoinCodeHash\?: string/);
 assert.match(helper,/subject\.joinCodeHash !== requiredJoinCodeHash/);
 assert.match(helper,/subject\.joinCodeExpiresAt <= new Date\(\)/);
});
