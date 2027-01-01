const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/tenant-invitations.ts"), "utf8");
const portalLinksSource = fs.readFileSync(path.join(__dirname, "../src/lib/portal-links.ts"), "utf8");
const portalLinksCompiled = ts.transpileModule(portalLinksSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const portalLinksModule = { exports: {} };
new Function("exports", "module", "require", portalLinksCompiled)(portalLinksModule.exports, portalLinksModule, require);
const { portalAppUrl, SAGA_APP_ORIGIN } = portalLinksModule.exports;
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const mod = { exports: {} };
new Function("exports", "module", "require", compiled)(
  mod.exports,
  mod,
  (id) => id === "@/lib/portal-links" ? portalLinksModule.exports : require(id)
);
const { createTenantInvitationToken, tenantInvitationDigest, tenantInvitationUrl } = mod.exports;

test("tenant invitations use opaque random bearer tokens and store only their digest", () => {
  const first = createTenantInvitationToken();
  const second = createTenantInvitationToken();
  assert.match(first.token, /^[a-f0-9]{64}$/);
  assert.equal(first.tokenHash, createHash("sha256").update(first.token).digest("hex"));
  assert.equal(tenantInvitationDigest(first.token), first.tokenHash);
  assert.notEqual(first.token, second.token);
  assert.notEqual(first.tokenHash, second.tokenHash);
});

test("notification links always use the canonical SAGA app domain, not legacy or request hosts", () => {
  const original = process.env.APP_URL;
  process.env.APP_URL = "https://mysaga.vercel.app";
  try {
    assert.equal(SAGA_APP_ORIGIN, "https://my.sagaportal.online");
    assert.equal(portalAppUrl("/dashboard").toString(), "https://my.sagaportal.online/dashboard");
    assert.equal(tenantInvitationUrl("abc123", "https://mysaga.vercel.app/api/invite"), "https://my.sagaportal.online/register?invite=abc123");
  } finally {
    if (original === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = original;
  }
});


test("tenant invitation routes bind reads, writes, and audit events to revalidated admin transactions", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/[schoolId]/invitations/route.ts"),
    "utf8"
  );

  assert.match(route, /export async function GET/);
  assert.match(route, /export async function POST/);
  assert.match(route, /export async function DELETE/);
  assert.equal((route.match(/withInvitationAdminTransaction\(/g) || []).length, 3);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /isSchoolAdmin: true/);
  assert.match(route, /SCHOOL_ADMIN_ACCESS_REVOKED/);
  assert.match(route, /TENANT_MANAGER_ACCESS_REVOKED/);
  assert.match(route, /configuredTenantManagerEmail\(\)/);
  assert.match(route, /FOR SHARE/);
  assert.match(route, /FOR UPDATE/);
  assert.match(route, /lockActiveSchool/);
  assert.match(route, /subscriptionStatus !== "ACTIVE"/);
  assert.match(route, /SCHOOL_NOT_ACTIVE/);
  assert.match(route, /SCHOOL_NOT_FOUND/);

  assert.match(route, /INVITATION_REQUEST_BODY_LIMIT = 2_048/);
  assert.match(route, /readJsonBodyLimited\(request, INVITATION_REQUEST_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /status: 413/);
  assert.doesNotMatch(route, /request\.json\(\)/);

  assert.match(route, /parsed\.data\.role === "SCHOOL_ADMIN" && !isTenantManager/);
  assert.match(route, /pg_advisory_xact_lock/);
  assert.match(route, /INVITATION_EMAIL_ALREADY_REGISTERED/);
  assert.match(route, /transaction\.tenantInvitation\.deleteMany/);
  assert.match(route, /transaction\.tenantInvitation\.create/);
  assert.match(route, /transaction\.auditEvent\.create/);
  assert.match(route, /transaction\.tenantInvitation\.findMany/);
  assert.doesNotMatch(route, /prisma\.tenantInvitation\.(findMany|deleteMany|create)/);

  const invitationTransaction = route.indexOf("const invitation = await withInvitationAdminTransaction");
  const mailDispatch = route.indexOf("await sendPortalEmail");
  assert.ok(invitationTransaction >= 0 && mailDispatch > invitationTransaction,
    "Invitation email must remain outside the committed invitation/audit transaction.");

  const deleteTransaction = route.indexOf("await withInvitationAdminTransaction(", route.indexOf("export async function DELETE"));
  const deleteWrite = route.indexOf("transaction.tenantInvitation.deleteMany", deleteTransaction);
  const deleteAudit = route.indexOf("transaction.auditEvent.create", deleteTransaction);
  assert.ok(deleteTransaction >= 0 && deleteWrite > deleteTransaction && deleteAudit > deleteWrite,
    "Revocation and its audit event must commit in the same authorization transaction.");

  const registration = fs.readFileSync(
    path.join(__dirname, "../src/app/api/auth/register/route.ts"),
    "utf8"
  );
  const acceptanceLock = registration.indexOf("tenant-invitation:${invitation.schoolId}:${normalizedEmail}");
  const invitationClaim = registration.indexOf("tx.tenantInvitation.updateMany");
  assert.ok(acceptanceLock >= 0 && invitationClaim > acceptanceLock,
    "Public invitation acceptance must share the admin invitation-replacement advisory lock.");
  assert.ok(route.includes("tenant-invitation:${schoolId}:${email}"),
    "Admin invitation replacement and public acceptance must use the same school/email lock key.");
});
