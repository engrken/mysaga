import test from "node:test";
import assert from "node:assert/strict";
import {
  createR2CandidateDigest,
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
  assert.match(script, /NO_ACTIVE_UPLOAD_WRITES/);
  assert.match(script, /--max-delete must be an integer from 1 to 1000/);
  assert.match(script, /SET TRANSACTION READ ONLY/);
  assert.match(script, /R2_CLEANUP_DATABASE_URL/);
  assert.doesNotMatch(script, /process\.env\.DATABASE_URL/);
  assert.match(script, /databaseUrl\.searchParams\.set\("sslmode", "verify-full"\)/);
  assert.match(script, /R2_CLEANUP_DATABASE_ROLE/);
  assert.match(script, /async function assertSafeReferenceReadRole/);
  assert.match(script, /rolsuper/);
  assert.match(script, /rolbypassrls/);
  assert.match(script, /has_table_privilege/);
  assert.match(script, /has_any_column_privilege/);
  assert.match(script, /ownsTable/);
  assert.match(script, /hasWritePrivileges/);
  assert.doesNotMatch(script, /MAIN_POSTGRES_PRISMA_URL/);
  assert.match(script, /await assertSafeReferenceReadRole\(prisma\)/);
  assert.match(script, /async function isStillReferenced/);
  assert.match(script, /DeleteObjectCommand/);
  assert.match(script, /Dry run only\. No R2 objects were changed/);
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
  assert.match(script, /async function scanEligibleObjects/);
  assert.match(script, /R2_ORPHAN_CLEANUP_PREFIXES/);
  assert.match(script, /Prefix: prefix/);
  assert.match(script, /isEligibleR2OrphanCandidate\(object, now, minAgeHours\)/);
  assert.doesNotMatch(script, /objects\.push\(\.\.\.\(page\.Contents/);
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
  ]) {
    const unsafeRows = validRows.map(row => ({ ...row, ...unsafePatch }));
    assert.equal(isSafeR2CleanupDatabaseRole(expectedRole, unsafeRows), false);
  }

  const duplicateTableRows = validRows.map(row => ({ ...row }));
  duplicateTableRows[0].tableName = duplicateTableRows[1].tableName;
  assert.equal(isSafeR2CleanupDatabaseRole(expectedRole, duplicateTableRows), false);
});

test("orphan scan batches database reference checks per S3 page and caps retained apply candidates", () => {
  const script = readFileSync(new URL("../scripts/cleanup-r2-orphan-objects.mjs", import.meta.url), "utf8");
  assert.match(script, /async function readReferencedKeysForKeys/);
  assert.match(script, /refs\."key" = ANY\(\$1::text\[\]\)/);
  assert.match(script, /async function scanEligibleObjects/);
  assert.match(script, /MaxKeys: 1000/);
  assert.match(script, /inventory\.candidates\.length < candidateLimit/);
  assert.doesNotMatch(script, /const referencedKeys = await withReadOnlyTransaction\(prisma, readReferencedKeys\)/);
  assert.doesNotMatch(script, /const eligible = \[\]/);
});

test("R2 reference coverage matches every Prisma file-key holder and JSON attachment store", () => {
  const schema = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  const script = readFileSync(new URL("../scripts/cleanup-r2-orphan-objects.mjs", import.meta.url), "utf8");
  const contentImages = readFileSync(new URL("../src/lib/content-images.ts", import.meta.url), "utf8");
  const newline = String.fromCharCode(10);

  const models = schema.split(newline + "model ").slice(1).map(block => {
    const headerEnd = block.indexOf(newline);
    const modelEnd = block.indexOf(newline + "}");
    return {
      name: block.slice(0, headerEnd).trim().split(" ")[0],
      body: block.slice(headerEnd, modelEnd < 0 ? undefined : modelEnd)
    };
  });
  const fileKeyModels = models
    .filter(model => model.body.split(newline).some(line => line.trim().startsWith("fileKey ")))
    .map(model => model.name)
    .sort();

  assert.deepEqual(fileKeyModels, [
    "ActivitySubmission",
    "ActivitySubmissionFile",
    "ClassActivityAttachment",
    "ClassChatMessage",
    "LmsLessonAttachment",
  ]);

  for (const model of fileKeyModels) {
    assert.ok(script.includes('FROM "' + model + '"'), "R2 reference query must include " + model);
  }

  const submission = models.find(model => model.name === "ActivitySubmission")?.body ?? "";
  const quizResponse = models.find(model => model.name === "LmsQuizResponse")?.body ?? "";
  assert.ok(submission.split(newline).some(line => line.trim().startsWith("files Json?")));
  assert.ok(quizResponse.split(newline).some(line => line.trim().startsWith("studentAnswerJson Json?")));
  assert.ok(script.includes('submission."files"'));
  assert.ok(script.includes('response."studentAnswerJson"'));

  assert.ok(contentImages.includes("content-images/lms/"));
  assert.ok(contentImages.includes("content-images/activity/"));
  assert.ok(script.includes('FROM "LmsLessonAttachment"'), "LMS Content Canvas images must resolve through lesson attachments");
  assert.ok(script.includes('FROM "ClassActivityAttachment"'), "Activity Content Canvas images must resolve through activity attachments");
});


test("apply requires the unchanged dry-run orphan candidate digest before the first delete", () => {
  const script = readFileSync(new URL("../scripts/cleanup-r2-orphan-objects.mjs", import.meta.url), "utf8");
  assert.match(script, /createR2CandidateDigest\(\{/);
  assert.match(script, /candidateDigestSum/);
  assert.match(script, /bucket,/);
  assert.match(script, /minAgeHours,/);
  assert.match(script, /maxDelete,/);
  assert.match(script, /candidateDigestXor/);
  assert.match(script, /--confirm-candidate-digest/);
  assert.match(script, /candidateDigest: inventory\.candidateDigest/);
  const mismatchGuard = script.indexOf("if (inventory.candidateDigest !== confirmedCandidateDigest)");
  const firstDelete = script.indexOf("client.send(new DeleteObjectCommand");
  assert.ok(mismatchGuard >= 0 && firstDelete > mismatchGuard, "digest mismatch must stop execution before the first provider delete");
  assert.match(script, /candidate digest mismatch; no objects were deleted/i);
});


test("reviewed R2 candidate digest is bound to bucket, age threshold and deletion cap", () => {
  const input = {
    bucket: "saga-private",
    minAgeHours: 168,
    maxDelete: 100,
    candidateCount: 12,
    candidateDigestSum: "1".repeat(64),
    candidateDigestXor: "2".repeat(64),
  };
  const reviewed = createR2CandidateDigest(input);
  assert.match(reviewed, /^[a-f0-9]{64}$/);
  assert.equal(createR2CandidateDigest({ ...input }), reviewed);

  for (const change of [
    { bucket: "saga-private-2" },
    { minAgeHours: 169 },
    { maxDelete: 101 },
    { candidateCount: 13 },
    { candidateDigestSum: "3".repeat(64) },
    { candidateDigestXor: "4".repeat(64) },
  ]) {
    assert.notEqual(createR2CandidateDigest({ ...input, ...change }), reviewed);
  }

  assert.throws(
    () => createR2CandidateDigest({ ...input, maxDelete: 1001 }),
    /Invalid R2 orphan candidate digest inputs/
  );
});

test("partial R2 deletion failures produce a non-zero process exit status", () => {
  const script = readFileSync(new URL("../scripts/cleanup-r2-orphan-objects.mjs", import.meta.url), "utf8");
  assert.match(script, /if \(report\.failed > 0\) \{\s*process\.exitCode = 1;/);
  assert.match(script, /One or more R2 orphan deletions failed/);
});
