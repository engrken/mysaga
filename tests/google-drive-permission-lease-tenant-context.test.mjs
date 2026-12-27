import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("Drive permission lease schema is unique per school, file and recipient Google identity", () => {
  const schema = read("prisma/schema.prisma");
  const start = schema.indexOf("model GoogleDrivePermissionLease");
  const end = schema.indexOf("\n}\n", start);
  const model = schema.slice(start, end);
  assert.ok(start >= 0 && end > start, "lease model must exist");
  assert.match(schema, /enum GoogleDrivePermissionLeaseAction\s*\{\s*GRANT\s+REVOKE\s*\}/);
  assert.match(schema, /enum GoogleDrivePermissionLeaseStatus\s*\{\s*ACTIVE\s+RECOVERY_REQUIRED\s*\}/);
  assert.match(model, /@@id\(\[schoolId, fileId, googleSubject\]/);
  assert.match(model, /operationToken\\s+String\\s+@unique/);
  assert.match(model, /ownerGoogleSubject\\s+String/);
  assert.match(model, /subjectId\\s+String/);
  assert.match(model, /managedBySaga\\s+Boolean/);
  assert.match(model, /owner\s+User[\s\S]*?fields: \[schoolId, ownerUserId\]/);
  assert.match(model, /recipient\s+User[\s\S]*?fields: \[schoolId, recipientUserId\]/);
  assert.match(schema, /googleDrivePermissionLeases GoogleDrivePermissionLease\[\]/);
  assert.match(schema, /googleDrivePermissionLeasesOwned GoogleDrivePermissionLease\[\] @relation\("GoogleDrivePermissionLeaseOwner"\)/);
  assert.match(schema, /googleDrivePermissionLeasesReceived GoogleDrivePermissionLease\[\] @relation\("GoogleDrivePermissionLeaseRecipient"\)/);
});

test("lease migration creates tenant-composite ownership constraints and durable recovery states", () => {
  const migration = read("prisma/migrations/20261227000100_google_drive_permission_leases/migration.sql");
  assert.match(migration, /CREATE TYPE "GoogleDrivePermissionLeaseAction" AS ENUM \('GRANT', 'REVOKE'\)/);
  assert.match(migration, /CREATE TYPE "GoogleDrivePermissionLeaseStatus" AS ENUM \('ACTIVE', 'RECOVERY_REQUIRED'\)/);
  assert.match(migration, /PRIMARY KEY \("schoolId", "fileId", "googleSubject"\)/);
  assert.match(migration, /FOREIGN KEY \("schoolId", "ownerUserId"\) REFERENCES "User"\("schoolId", "id"\)/);
  assert.match(migration, /FOREIGN KEY \("schoolId", "recipientUserId"\) REFERENCES "User"\("schoolId", "id"\)/);
  assert.match(migration, /ON DELETE CASCADE/);
  assert.doesNotMatch(migration, /expiresAt|leaseTimeout|interval/i);
});

test("lease helper rejects every competing claim and release requires the exact operation token", () => {
  const lease = read("src/lib/google-drive-permission-lease.ts");
  assert.match(lease, /randomUUID\(\)/);
  assert.match(lease, /ON CONFLICT \("schoolId", "fileId", "googleSubject"\) DO NOTHING/);
  assert.match(lease, /GoogleDrivePermissionLeaseBusyError/);
  assert.match(lease, /status: "RECOVERY_REQUIRED"/);
  assert.match(lease, /operationToken,/);
  assert.match(lease, /deleteMany\([\s\S]*?operationToken,[\s\S]*?action: input\.action/);
  assert.doesNotMatch(lease, /deleteMany\([\s\S]*?updatedAt|expiresAt|leaseTimeout/i);
});

test("grant claims before provider inspection and atomically commits the entitlement before releasing the lease", () => {
  const source = read("src/lib/google-drive-permissions.ts");
  const start = source.indexOf("async function recordDrivePermission");
  const end = source.indexOf("export async function grantGoogleDriveFileReaderAccess", start);
  const grant = source.slice(start, end);
  const claim = grant.indexOf("claimGoogleDrivePermissionLease(tx, leaseInput)");
  const provider = grant.indexOf("ensureDirectReaderPermission(");
  const persist = grant.indexOf("tx.googleDriveFilePermission.upsert");
  const release = grant.indexOf("releaseGoogleDrivePermissionLease(tx, leaseInput, claim.operationToken)");
  const recovery = grant.indexOf('status: "RECOVERY_REQUIRED"');
  assert.ok(claim >= 0 && provider > claim, "lease must be claimed before Google Drive API calls");
  assert.ok(persist > provider && release > persist, "ledger persistence must precede lease release");
  assert.ok(recovery > provider, "provider uncertainty must keep the lease for recovery");
  assert.match(grant, /verifyPermissionOwnerScope\(tx, input\)/);
  assert.match(grant, /permissionRecordId: record\.id/);
});

test("revocation claims the same shared key, validates its claim and holds it across external provider DELETE", () => {
  const source = read("src/lib/google-drive-permission-lifecycle.ts");
  const claim = source.indexOf("claimGoogleDrivePermissionLease(tx, leaseInput)");
  const providerRead = source.indexOf("providerPermission = await googleDriveRequest");
  const finalCheck = source.indexOf("const stillLast = await withLifecycleTransaction", providerRead);
  const providerDelete = source.indexOf('{ method: "DELETE" }', finalCheck);
  const revokeAndRelease = source.indexOf("await markRevoked(input.actor, input.schoolId, preflight.row.id, null, activeLease)", providerDelete);
  assert.ok(claim >= 0 && providerRead > claim);
  assert.ok(finalCheck > providerRead && providerDelete > finalCheck);
  assert.ok(revokeAndRelease > providerDelete);
  assert.match(source, /operationToken: activeLease!\.operationToken/);
  assert.match(source, /action: "REVOKE"/);
  assert.match(source, /retainGoogleDrivePermissionLeaseForRecovery/);
  assert.match(source, /cause instanceof GoogleDrivePermissionLeaseBusyError/);
});

test("lease-busy and ambiguous provider outcomes fail closed without automatically expiring the claim", () => {
  const grant = read("src/lib/google-drive-permissions.ts");
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  const lease = read("src/lib/google-drive-permission-lease.ts");
  assert.match(grant, /status: "RECOVERY_REQUIRED"/);
  assert.match(lifecycle, /summary\.pending \+= 1;\s*continue;/);
  assert.match(lease, /status: "RECOVERY_REQUIRED"/);
  assert.doesNotMatch(lease, /deleteMany\([\s\S]{0,500}(?:expiresAt|updatedAt)/);
});

test("Drive permission grant and revoke share the same lease utility", () => {
  assert.match(read("src/lib/google-drive-permissions.ts"), /from "@\/lib\/google-drive-permission-lease"/);
  assert.match(read("src/lib/google-drive-permission-lifecycle.ts"), /from "@\/lib\/google-drive-permission-lease"/);
});

test("owner reconnect performs exact-scope recovery before retrying revocations", () => {
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  const recoveryStart = lifecycle.indexOf("export async function recoverGoogleDrivePermissionLeasesForOwner");
  const retryStart = lifecycle.indexOf("export async function retryGoogleDrivePermissionRevocationsForOwner");
  const recovery = lifecycle.slice(recoveryStart, retryStart);
  const retry = lifecycle.slice(retryStart);
  assert.ok(recoveryStart >= 0 && retryStart > recoveryStart);
  assert.match(recovery, /status: "RECOVERY_REQUIRED"/);
  assert.doesNotMatch(recovery, /staleClaimBefore|10 \\* 60_000|status: "ACTIVE"/);
  assert.match(recovery, /An abandoned ACTIVE claim is never taken over/);
  assert.match(recovery, /input\\.actor\\.id !== input\\.ownerUserId/);
  assert.match(recovery, /ownerConnection\.googleSubject !== lease\.ownerGoogleSubject/);
  assert.match(recovery, /verifyGoogleDrivePermissionGrantOwnerScope\(tx, grantInput\)/);
  assert.match(recovery, /lease\.managedBySaga && lease\.permissionId === providerPermission\.id/);
  assert.match(recovery, /releaseGoogleDrivePermissionLease/);
  assert.match(recovery, /The lease remains locked for manual review/);
  assert.match(retry, /await recoverGoogleDrivePermissionLeasesForOwner\(input\)/);
});
