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
