const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const read = relative => fs.readFileSync(path.join(__dirname, "..", relative), "utf8");
test("public invitation preview validates hashed, active draft invitations and exposes only class and school labels", () => {
 const route=read("src/app/api/auth/class-invitation/route.ts");
 assert.match(route,/normalizeClassJoinCode/); assert.match(route,/hashClassJoinCode/);
 assert.match(route,/joinCodeExpiresAt: \{ gt: new Date\(\) \}/); assert.match(route,/gradeStatus: "DRAFT"/);
 assert.match(route,/if \(!subject \|\| !subject\.school\.isActive\)/);
 assert.match(route,/class: \{ code: subject\.code, title: subject\.title \}/);
 assert.match(route,/school: \{ id: subject\.school\.id, name: subject\.school\.name \}/);
 assert.match(route,/Cache-Control.*private, no-store/);
 assert.doesNotMatch(route,/enrollment\.findMany|studentDirectory|fullName/);
});
test("registration binds the class code hash to email verification and row-locks follow-on enrollment", () => {
 const route = read("src/app/api/auth/register/route.ts");
 const context = read("src/lib/tenant-context.ts");
 assert.ok(route.includes("classInviteCode: z.string().trim().max(32).optional()"));
 assert.ok(route.includes('const classInviteHash = normalizedClassInviteCode ? hashClassJoinCode(normalizedClassInviteCode) : ""'));
 assert.ok(route.includes('invitation?.tokenHash || "", classInviteHash'));
 assert.ok(route.includes("findPublicClassInvitation(classInviteHash)"));
 assert.ok(route.includes("withPublicAccountRegistrationContextInTransaction"));
 assert.ok(route.includes("sessionVersion: user.sessionVersion"));
 assert.ok(route.includes("enrollVerifiedStudentInTransaction("));
 assert.ok(route.includes('invitedSubject.school.subscriptionStatus !== "ACTIVE"'));
 assert.ok(!route.includes("enrollVerifiedStudent(invitedSubject.id"));
 assert.ok(route.includes("classEnrollmentError(error).error"));
 assert.ok(route.includes("classInviteMessage"));
 assert.ok(route.includes("studentDirectory.findUnique"));
 assert.ok(route.includes("studentProfile.email.toLowerCase() !== normalizedEmail"));
 assert.ok(context.includes("joinCodeExpiresAt: { gt: new Date() }"));
 assert.ok(context.includes('gradeStatus: "DRAFT"'));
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
 assert.match(route,/enrollVerifiedStudent\(subject\.id, student\.schoolId, verified, student\.id, hash\)/);
 const enrollment=read("src/lib/class-enrollment.ts");
 assert.match(enrollment,/requiredJoinCodeHash\?: string/);
 assert.match(enrollment,/subject\.joinCodeHash !== requiredJoinCodeHash/);
 assert.match(enrollment,/subject\.joinCodeExpiresAt <= new Date\(\)/);
});
