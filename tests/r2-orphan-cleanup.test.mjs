import test from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedR2OrphanPrefix,
  isEligibleR2OrphanCandidate,
  R2_ORPHAN_CLEANUP_MIN_AGE_HOURS,
  R2_ORPHAN_CLEANUP_PREFIXES,
  R2_ORPHAN_CLEANUP_REFERENCE_TABLES,
  isSafeR2CleanupDatabaseRole,
} from "../src/lib/r2-orphan-cleanup-core.mjs";
import { readFileSync } from "node:fs";

const now = Date.UTC(2026, 11, 26);

test("orphan audit allowlist covers the current private R2 upload namespaces only", () => {
  for (const prefix of [
    "assignments/",
    "activity-materials/",
    "lms-lessons/",
    "quiz-responses/",
    "content-images/lms/",
    "content-images/activity/",
    "class-chat-messages/",
  ]) {
    assert.ok(R2_ORPHAN_CLEANUP_PREFIXES.includes(prefix));
    assert.equal(isAllowedR2OrphanPrefix(prefix + "example/object"), true);
  }
  assert.equal(isAllowedR2OrphanPrefix("content-images/lms/class/teacher/image"), true);
  assert.equal(isAllowedR2OrphanPrefix("content-images/activity/class/teacher/image"), true);
  assert.equal(isAllowedR2OrphanPrefix("backups/example"), false);
  assert.equal(isAllowedR2OrphanPrefix("unknown/example"), false);
});

test("only allowlisted objects older than the seven-day grace period are eligible", () => {
  const cutoff = new Date(now - R2_ORPHAN_CLEANUP_MIN_AGE_HOURS * 60 * 60 * 1000);
  assert.equal(isEligibleR2OrphanCandidate({ Key: "assignments/a/b-file", LastModified: cutoff }, now), true);
  assert.equal(isEligibleR2OrphanCandidate({
    Key: "assignments/a/b-file",
    LastModified: new Date(cutoff.getTime() + 1),
  }, now), false);
  assert.equal(isEligibleR2OrphanCandidate({
    Key: "unmanaged/file",
    LastModified: new Date(cutoff.getTime() - 1),
  }, now), false);
  assert.equal(isEligibleR2OrphanCandidate({
    Key: "lms-lessons/a/file",
    LastModified: new Date(cutoff.getTime() - 1),
  }, now, 24), false);
});

test("malformed S3 listing entries are never cleanup candidates", () => {
  assert.equal(isEligibleR2OrphanCandidate(null, now), false);
  assert.equal(isEligibleR2OrphanCandidate({}, now), false);
  assert.equal(isEligibleR2OrphanCandidate({ Key: "assignments/a/file" }, now), false);
  assert.equal(isEligibleR2OrphanCandidate({
    Key: "assignments/a/file",
    LastModified: "2026-01-01",
  }, now), false);
});

test("cleanup implementation defaults to dry-run and requires explicit bounded apply confirmation", () => {
  const script = readFileSync(new URL("../scripts/cleanup-r2-orphan-objects.mjs", import.meta.url), "utf8");
  assert.match(script, /const apply = hasFlag\("--apply"\)/);
  assert.match(script, /R2_ORPHAN_CLEANUP_MIN_AGE_HOURS/);
  assert.match(script, /confirmedBucket !== bucket/);
  assert.match(script, /NO_ACTIVE_UPLOAD_WRITES_AND_DRAFTS/);
  assert.match(script, /--max-delete must be an integer from 1 to 1000/);
  assert.match(script, /SET TRANSACTION READ ONLY/);
  assert.match(script, /R2_CLEANUP_DATABASE_ROLE/);
  assert.match(script, /async function assertSafeReferenceReadRole/);
  assert.match(script, /rolsuper/);
  assert.match(script, /rolbypassrls/);
  assert.match(script, /has_table_privilege/);
  assert.match(script, /has_any_column_privilege/);
  assert.match(script, /ownsTable/);
  assert.match(script, /hasWritePrivileges/);
  assert.match(script, /ownsAnyUserRelation/);
  assert.match(script, /ownsAnyUserFunction/);
  assert.match(script, /ownsAnyUserType/);
  assert.match(script, /ownsAnyExtension/);
  assert.match(script, /canCreateInAnyUserSchema/);
  assert.match(script, /canExecuteSecurityDefinerFunction/);
  assert.match(script, /hasSequenceWritePrivileges/);
  assert.doesNotMatch(script, /MAIN_POSTGRES_PRISMA_URL/);
  assert.match(script, /await assertSafeReferenceReadRole\(prisma\)/);
  assert.match(script, /async function readReferencedKeys\(tx, candidateKeys = null\)/);
  assert.match(script, /ANY\(\$1::text\[\]\)/);
  assert.match(script, /const toRecheck = candidates\.slice\(0, maxDelete - applyAttempts\)/);
  assert.match(script, /DeleteObjectCommand/);
  assert.match(script, /Dry run only\. No R2 objects were changed/);
  assert.match(script, /FROM "ClassActivityAttachment"/);
  assert.match(script, /FROM "LmsLessonAttachment"/);
  assert.match(script, /ClassActivityAttachment/);
  assert.match(script, /ActivitySubmissionFile/);
  assert.match(script, /LmsLessonAttachment/);
  assert.match(script, /ClassChatMessage/);
  assert.match(script, /LmsQuizResponse/);
});


test("cleanup uses the repository Prisma 7 PostgreSQL adapter and bounds listing memory to aged candidates", () => {
  const script = readFileSync(new URL("../scripts/cleanup-r2-orphan-objects.mjs", import.meta.url), "utf8");
  assert.match(script, /import \{ PrismaPg \} from "@prisma\/adapter-pg"/);
  assert.match(script, /from "\.\.\/src\/generated\/prisma\/client\.ts"/);
  assert.match(script, /new PrismaClient\(\{ adapter \}\)/);
  assert.match(script, /SET TRANSACTION READ ONLY/);
  assert.match(script, /async function scanEligibleObjects\(client, bucket, now, minAgeHours, onEligibleObject\)/);
  assert.match(script, /scanEligibleObjects\(client, bucket, now, minAgeHours,/);
  assert.match(script, /await onEligibleObjects\(eligible\)/);
  assert.doesNotMatch(script, /eligible\.push\(object\)/);
  assert.doesNotMatch(script, /isStillReferenced/);
  assert.doesNotMatch(script, /const candidates = inScope\.filter/);
  assert.match(script, /R2_ORPHAN_CLEANUP_PREFIXES/);
  assert.match(script, /Prefix: prefix/);
  assert.match(script, /isEligibleR2OrphanCandidate\(object, now, minAgeHours\)/);
  assert.doesNotMatch(script, /objects\.push\(\.\.\.\(page\.Contents/);
  assert.doesNotMatch(script, /eligible\.push\(object\)/);
});


test("R2 cleanup accepts only the explicitly named, cross-tenant read-only maintenance role", () => {
  const expectedRole = "saga_r2_cleanup_readonly";
  const validRows = R2_ORPHAN_CLEANUP_REFERENCE_TABLES.map(tableName => ({
    tableName,
    roleName: expectedRole,
    isSuperuser: false,
    bypassesRls: true,
    canCreateDatabase: false,
    canCreateRoles: false,
    canReplicate: false,
    canLogin: true,
    ownsDatabase: false,
    canConnect: true,
    ownsTable: false,
    ownsSchema: false,
    canCreateInSchema: false,
    canCreateInDatabase: false,
    canUseSchema: true,
    hasNoGrantedRoles: true,
    canSelect: true,
    hasWritePrivileges: false,
    ownsAnyUserRelation: false,
    ownsAnyUserFunction: false,
    ownsAnyUserType: false,
    ownsAnyExtension: false,
    canCreateInAnyUserSchema: false,
    canExecuteSecurityDefinerFunction: false,
    hasSequenceWritePrivileges: false,
  }));

  assert.equal(isSafeR2CleanupDatabaseRole(expectedRole, validRows), true);
  assert.equal(isSafeR2CleanupDatabaseRole("another_role", validRows), false);
  assert.equal(isSafeR2CleanupDatabaseRole("", validRows), false);
  assert.equal(isSafeR2CleanupDatabaseRole(expectedRole, validRows.slice(1)), false);

  for (const unsafePatch of [
    { isSuperuser: true },
    { bypassesRls: false },
    { canCreateDatabase: true },
    { canCreateRoles: true },
    { canReplicate: true },
    { canLogin: false },
    { ownsDatabase: true },
    { canConnect: false },
    { ownsTable: true },
    { ownsSchema: true },
    { canCreateInSchema: true },
    { canCreateInDatabase: true },
    { canUseSchema: false },
    { hasNoGrantedRoles: false },
    { canSelect: false },
    { hasWritePrivileges: true },
    { ownsAnyUserRelation: true },
    { ownsAnyUserFunction: true },
    { ownsAnyUserType: true },
    { ownsAnyExtension: true },
    { canCreateInAnyUserSchema: true },
    { canExecuteSecurityDefinerFunction: true },
    { hasSequenceWritePrivileges: true },
  ]) {
    const unsafeRows = validRows.map(row => ({ ...row, ...unsafePatch }));
    assert.equal(isSafeR2CleanupDatabaseRole(expectedRole, unsafeRows), false);
  }

  const duplicateTableRows = validRows.map(row => ({ ...row }));
  duplicateTableRows[0].tableName = duplicateTableRows[1].tableName;
  assert.equal(isSafeR2CleanupDatabaseRole(expectedRole, duplicateTableRows), false);
});
