const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

test("private media route permits the school's separate department logo path", () => {
  const source = fs.readFileSync("src/app/api/media/route.ts", "utf8");
  assert.match(source, /schools\/\$\{user\.schoolId\}\/department-logo\//);
  assert.match(source, /schools\/\$\{user\.schoolId\}\/logo\//);
});

test("department logo upload persists to its own school field and blob prefix", () => {
  const source = fs.readFileSync("src/app/api/profile/media/route.ts", "utf8");
  assert.match(source, /kind === "school-logo" \? "logo" : "department-logo"/);
  assert.match(source, /const field = kind === "school-logo" \? "logoPath" : "departmentLogoPath"/);
  assert.match(source, /data: \{ \[field\]: pathname \}/);
});


test("profile image and school logo metadata are committed under the authenticated tenant principal", () => {
  const source = fs.readFileSync("src/app/api/profile/media/route.ts", "utf8");
  assert.match(source, /withSchoolPrincipalContextTransaction/);
  assert.match(source, /id: user\.id[\s\S]*schoolId: user\.schoolId[\s\S]*role: user\.role/);
  assert.ok(source.includes('tx.$queryRaw<Array<{ profileImagePath: string | null }>>'));
  assert.match(source, /tx\.user\.updateMany/);
  assert.ok(source.includes('tx.$queryRaw<Array<{'));
  assert.match(source, /tx\.school\.update/);
  assert.ok(source.includes('FROM "User"'));
  assert.ok(source.includes('FROM "School"'));
  const userLockStart = source.indexOf('FROM "User"');
  const userLockEnd = source.indexOf("FOR UPDATE", userLockStart);
  assert.ok(userLockStart >= 0 && userLockEnd > userLockStart && source.indexOf("tx.user.updateMany") > userLockEnd, "profile metadata row must be locked before replacement");
  const schoolLockStart = source.indexOf('FROM "School"');
  const schoolLockEnd = source.indexOf("FOR UPDATE", schoolLockStart);
  assert.ok(schoolLockStart >= 0 && schoolLockEnd > schoolLockStart && source.indexOf("tx.school.update") > schoolLockEnd, "school branding row must be locked before replacement");
  assert.match(source, /SchoolPrincipalContextError/);
  assert.match(source, /user\.isDemo[\s\S]*status: 423/);
  assert.doesNotMatch(source, /\bprisma\./, "profile media metadata must not escape through root Prisma");
  assert.ok(source.indexOf("const blob = await put(") < source.indexOf("const previousPath = await withSchoolPrincipalContextTransaction("), "Blob upload must complete before the database transaction");
  assert.ok(source.indexOf("const previousPath = await withSchoolPrincipalContextTransaction(") < source.indexOf("await del(previousPath)"), "old Blob deletion must occur after the metadata transaction commits");
});


test("profile media multipart payload is streamed under a hard request-size ceiling", () => {
  const source = fs.readFileSync("src/app/api/profile/media/route.ts", "utf8");
  assert.match(source, /MAX_REQUEST_BYTES = MAX_BYTES \+ 64 \* 1024/);
  assert.match(source, /content-length/);
  assert.ok(source.includes('if (!/^\\d+$/.test(declaredLength))'), "Content-Length must be parsed as decimal digits");
  assert.match(source, /request\.body\?\.getReader\(\)/);
  assert.match(source, /readRequestBodyLimited\(request: Request\): Promise<ArrayBuffer>/, "bounded multipart body is returned as an ArrayBuffer accepted by Request");
  assert.match(source, /totalBytes \+= value\.byteLength/);
  assert.match(source, /totalBytes > MAX_REQUEST_BYTES/);
  assert.match(source, /reader\.cancel\(\)/);
  assert.match(source, /new Request\(request\.url[\s\S]*body[\s\S]*\.formData\(\)/);
  assert.match(source, /MediaRequestBodyTooLargeError[\s\S]*status: 413/);
});


test("profile media transaction binds the current session generation when available", () => {
  const source = fs.readFileSync("src/app/api/profile/media/route.ts", "utf8");
  assert.match(source, /sessionVersion = "sessionVersion" in user/);
  assert.match(source, /\{ sessionVersion \}/);
});

test("profile media route validates the session before reading an optional session generation", () => {
  const source = fs.readFileSync("src/app/api/profile/media/route.ts", "utf8");
  assert.ok(source.indexOf("if (!user)") < source.indexOf("const sessionVersion ="), "a missing session must be rejected before optional property access");
});
