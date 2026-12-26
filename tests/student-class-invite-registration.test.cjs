const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const read = relative => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");
test("public invitation preview validates hashed, active draft invitations and exposes only class and school labels", () => {
 const route=read("src/app/api/auth/class-invitation/route.ts");
 const helper=read("src/lib/tenant-context.ts");
 assert.match(route,/normalizeClassJoinCode/); assert.match(route,/hashClassJoinCode/);
 assert.match(route,/findPublicClassInvitation\(digest\)/); assert.doesNotMatch(route,/prisma\./);
 assert.match(helper,/joinCodeExpiresAt: \{ gt: new Date\(\) \}/); assert.match(helper,/gradeStatus: "DRAFT"/);
 assert.match(route,/class: \{ code: subject\.code, title: subject\.title \}/);
 assert.match(route,/school: \{ id: subject\.school\.id, name: subject\.school\.name \}/);
 assert.match(route,/Cache-Control.*private, no-store/);
 assert.doesNotMatch(route,/enrollment\.findMany|studentDirectory|fullName/);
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

test("student portal invitation enrollment revalidates the hashed code inside the enrollment transaction", () => {
 const route=read("src/app/api/student/classes/route.ts");
 assert.match(route,/enrollVerifiedStudentInTransaction\(/);
 assert.match(route,/withSchoolPrincipalContextTransaction\(principalForStudent\(student\)/);
 assert.doesNotMatch(route,/prisma\./);
 assert.ok(route.indexOf("enrollVerifiedStudentInTransaction(") < route.indexOf("syncGoogleChatEnrollment("));
 const enrollment=read("src/lib/class-enrollment.ts");
 assert.match(enrollment,/requiredJoinCodeHash\?: string/);
 assert.match(enrollment,/subject\.joinCodeHash !== requiredJoinCodeHash/);
 assert.match(enrollment,/subject\.joinCodeExpiresAt <= new Date\(\)/);
});
