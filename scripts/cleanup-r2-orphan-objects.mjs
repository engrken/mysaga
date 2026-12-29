#!/usr/bin/env node
/**
 * Manual, dry-run-first R2 orphan inventory/cleanup.
 *
 * Default mode never deletes. Apply mode requires at least seven days of age,
 * an explicit bucket-name confirmation, a bounded delete count, and a fresh
 * database reference check immediately before each delete.
 */
import "dotenv/config";
import { DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { getR2BucketName, getR2Client } from "../src/lib/r2.ts";
import {
  isEligibleR2OrphanCandidate,
  R2_ORPHAN_CLEANUP_MIN_AGE_HOURS,
  R2_ORPHAN_CLEANUP_PREFIXES,
  R2_ORPHAN_CLEANUP_REFERENCE_TABLES,
  isSafeR2CleanupDatabaseRole,
} from "../src/lib/r2-orphan-cleanup-core.mjs";

const argv = process.argv.slice(2);
const hasFlag = name => argv.includes(name);
const getValue = name => {
  const prefix = name + "=";
  const item = argv.find(value => value.startsWith(prefix));
  return item ? item.slice(prefix.length) : null;
};
const apply = hasFlag("--apply");
const minAgeHours = Number(getValue("--min-age-hours") ?? R2_ORPHAN_CLEANUP_MIN_AGE_HOURS);
const maxDelete = Number(getValue("--max-delete") ?? 100);
const confirmedBucket = getValue("--confirm-bucket");
const noUploadWritesConfirmation = getValue("--confirm-no-upload-writes");

const REFERENCES_SQL = `
  SELECT "fileKey" AS "key"
  FROM "ClassActivityAttachment"
  WHERE "storageProvider" = 'CLOUDFLARE_R2' AND "fileKey" IS NOT NULL
  UNION
  SELECT "fileKey" AS "key"
  FROM "ActivitySubmission"
  WHERE "fileKey" IS NOT NULL
  UNION
  SELECT "fileKey" AS "key"
  FROM "ActivitySubmissionFile"
  WHERE "storageProvider" = 'CLOUDFLARE_R2' AND "fileKey" IS NOT NULL
  UNION
  SELECT "fileKey" AS "key"
  FROM "LmsLessonAttachment"
  WHERE "fileKey" IS NOT NULL
  UNION
  SELECT "fileKey" AS "key"
  FROM "ClassChatMessage"
  WHERE "fileKey" IS NOT NULL
  UNION
  SELECT attachment.value ->> 'fileKey' AS "key"
  FROM "ActivitySubmission" AS submission
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(submission."files") = 'array' THEN submission."files"
      ELSE '[]'::jsonb
    END
  ) AS attachment(value)
  WHERE attachment.value ->> 'fileKey' IS NOT NULL
  UNION
  SELECT attachment.value ->> 'fileKey' AS "key"
  FROM "LmsQuizResponse" AS response
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(response."studentAnswerJson" -> 'attachments') = 'array'
        THEN response."studentAnswerJson" -> 'attachments'
      ELSE '[]'::jsonb
    END
  ) AS attachment(value)
  WHERE attachment.value ->> 'fileKey' IS NOT NULL
`;

async function withReadOnlyTransaction(prisma, work) {
  return prisma.$transaction(async tx => {
    // This must remain the first statement in the transaction.
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return work(tx);
  }, { timeout: 60_000, maxWait: 10_000 });
}

async function readReferencedKeys(tx, candidateKeys = null) {
  if (Array.isArray(candidateKeys) && candidateKeys.length === 0) return new Set();
  const predicate = Array.isArray(candidateKeys)
    ? 'WHERE refs."key" = ANY($1::text[])'
    : 'WHERE refs."key" IS NOT NULL';
  const query = `
    SELECT DISTINCT refs."key"
    FROM (${REFERENCES_SQL}) AS refs
    ${predicate}
  `;
  const rows = Array.isArray(candidateKeys)
    ? await tx.$queryRawUnsafe(query, candidateKeys)
    : await tx.$queryRawUnsafe(query);
  return new Set(rows.map(row => row.key).filter(key => typeof key === "string"));
}

async function assertSafeReferenceReadRole(prisma) {
  const expectedRole = process.env.R2_CLEANUP_DATABASE_ROLE?.trim();
  if (!expectedRole) {
    throw new Error("R2_CLEANUP_DATABASE_ROLE must name the dedicated read-only maintenance role.");
  }

  const rows = await withReadOnlyTransaction(prisma, tx => tx.$queryRawUnsafe(`
    SELECT
      r.rolname AS "roleName",
      r.rolsuper AS "isSuperuser",
      r.rolbypassrls AS "bypassesRls",
      r.rolcreatedb AS "canCreateDatabase",
      r.rolcreaterole AS "canCreateRoles",
      r.rolreplication AS "canReplicate",
      r.rolcanlogin AS "canLogin",
      d.datdba = r.oid AS "ownsDatabase",
      has_database_privilege(current_user, current_database(), 'CONNECT') AS "canConnect",
      c.relname AS "tableName",
      c.relowner = r.oid AS "ownsTable",
      n.nspowner = r.oid AS "ownsSchema",
      has_schema_privilege(current_user, n.oid, 'CREATE') AS "canCreateInSchema",
      has_database_privilege(current_user, current_database(), 'CREATE') AS "canCreateInDatabase",
      has_schema_privilege(current_user, n.oid, 'USAGE') AS "canUseSchema",
      NOT EXISTS (
        SELECT 1 FROM pg_auth_members AS memberships WHERE memberships.member = r.oid
      ) AS "hasNoGrantedRoles",
      has_table_privilege(current_user, c.oid, 'SELECT') AS "canSelect",
      EXISTS (
        SELECT 1
        FROM pg_class AS writable_relation
        JOIN pg_namespace AS writable_schema ON writable_schema.oid = writable_relation.relnamespace
        WHERE writable_relation.relkind IN ('r', 'p')
          AND writable_schema.nspname <> 'information_schema'
          AND writable_schema.nspname NOT LIKE 'pg_%'
          AND (
            has_table_privilege(current_user, writable_relation.oid, 'INSERT') OR
            has_any_column_privilege(current_user, writable_relation.oid, 'INSERT') OR
            has_table_privilege(current_user, writable_relation.oid, 'UPDATE') OR
            has_any_column_privilege(current_user, writable_relation.oid, 'UPDATE') OR
            has_table_privilege(current_user, writable_relation.oid, 'DELETE') OR
            has_table_privilege(current_user, writable_relation.oid, 'TRUNCATE') OR
            has_table_privilege(current_user, writable_relation.oid, 'REFERENCES') OR
            has_any_column_privilege(current_user, writable_relation.oid, 'REFERENCES') OR
            has_table_privilege(current_user, writable_relation.oid, 'TRIGGER')
          )
      ) AS "hasWritePrivileges",
      EXISTS (
        SELECT 1
        FROM pg_class AS owned_relation
        JOIN pg_namespace AS owned_schema ON owned_schema.oid = owned_relation.relnamespace
        WHERE owned_relation.relowner = r.oid
          AND owned_schema.nspname <> 'information_schema'
          AND owned_schema.nspname NOT LIKE 'pg_%'
      ) AS "ownsAnyUserRelation",
      EXISTS (
        SELECT 1
        FROM pg_proc AS owned_function
        JOIN pg_namespace AS function_schema ON function_schema.oid = owned_function.pronamespace
        WHERE owned_function.proowner = r.oid
          AND function_schema.nspname <> 'information_schema'
          AND function_schema.nspname NOT LIKE 'pg_%'
      ) AS "ownsAnyUserFunction",
      EXISTS (
        SELECT 1
        FROM pg_type AS owned_type
        JOIN pg_namespace AS type_schema ON type_schema.oid = owned_type.typnamespace
        WHERE owned_type.typowner = r.oid
          AND type_schema.nspname <> 'information_schema'
          AND type_schema.nspname NOT LIKE 'pg_%'
      ) AS "ownsAnyUserType",
      EXISTS (
        SELECT 1 FROM pg_extension AS owned_extension WHERE owned_extension.extowner = r.oid
      ) AS "ownsAnyExtension",
      EXISTS (
        SELECT 1
        FROM pg_namespace AS writable_schema
        WHERE writable_schema.nspname <> 'information_schema'
          AND writable_schema.nspname NOT LIKE 'pg_%'
          AND has_schema_privilege(current_user, writable_schema.oid, 'CREATE')
      ) AS "canCreateInAnyUserSchema",
      EXISTS (
        SELECT 1
        FROM pg_proc AS privileged_function
        JOIN pg_namespace AS function_schema ON function_schema.oid = privileged_function.pronamespace
        WHERE privileged_function.prosecdef
          AND function_schema.nspname <> 'information_schema'
          AND function_schema.nspname NOT LIKE 'pg_%'
          AND has_function_privilege(current_user, privileged_function.oid, 'EXECUTE')
      ) AS "canExecuteSecurityDefinerFunction",
      EXISTS (
        SELECT 1
        FROM pg_class AS writable_sequence
        JOIN pg_namespace AS sequence_schema ON sequence_schema.oid = writable_sequence.relnamespace
        WHERE writable_sequence.relkind = 'S'
          AND sequence_schema.nspname <> 'information_schema'
          AND sequence_schema.nspname NOT LIKE 'pg_%'
          AND (
            has_sequence_privilege(current_user, writable_sequence.oid, 'USAGE') OR
            has_sequence_privilege(current_user, writable_sequence.oid, 'UPDATE')
          )
      ) AS "hasSequenceWritePrivileges"
    FROM pg_roles AS r
    JOIN pg_database AS d ON d.datname = current_database()
    JOIN pg_class AS c ON c.relkind IN ('r', 'p')
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE r.rolname = current_user
      AND n.nspname = 'public'
      AND c.relname = ANY($1::text[])
  `, [...R2_ORPHAN_CLEANUP_REFERENCE_TABLES]));

  if (!isSafeR2CleanupDatabaseRole(expectedRole, rows)) {
    throw new Error("Database role is not the expected non-owner, non-superuser, cross-tenant read-only maintenance role.");
  }
}

async function scanEligibleObjects(client, bucket, now, minAgeHours, onEligibleObjects) {
  let scannedObjects = 0;
  let eligibleObjects = 0;
  for (const prefix of R2_ORPHAN_CLEANUP_PREFIXES) {
    let continuationToken;
    do {
      const page = await client.send(new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        MaxKeys: 1000,
        ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
      }));
      const contents = page.Contents ?? [];
      scannedObjects += contents.length;
      const eligible = contents.filter(object =>
        isEligibleR2OrphanCandidate(object, now, minAgeHours)
      );
      eligibleObjects += eligible.length;
      if (eligible.length) await onEligibleObjects(eligible);
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      if (page.IsTruncated && !continuationToken) {
        throw new Error("R2 returned a truncated page without a continuation token.");
      }
    } while (continuationToken);
  }
  return { scannedObjects, eligibleObjects };
}

function validateOptions(bucket) {
  if (!Number.isFinite(minAgeHours) || minAgeHours < R2_ORPHAN_CLEANUP_MIN_AGE_HOURS) {
    throw new Error("Minimum age must be at least 168 hours (seven days).");
  }
  if (!Number.isSafeInteger(maxDelete) || maxDelete < 1 || maxDelete > 1000) {
    throw new Error("--max-delete must be an integer from 1 to 1000.");
  }
  if (apply && confirmedBucket !== bucket) {
    throw new Error("Apply mode requires --confirm-bucket to exactly match R2_BUCKET_NAME.");
  }
  if (apply && noUploadWritesConfirmation !== "NO_ACTIVE_UPLOAD_WRITES_AND_DRAFTS") {
    throw new Error("Apply mode requires --confirm-no-upload-writes=NO_ACTIVE_UPLOAD_WRITES_AND_DRAFTS after uploads are paused and no active content-editor drafts remain.");
  }
  if (!apply && (confirmedBucket || noUploadWritesConfirmation)) {
    throw new Error("Destructive confirmations are only accepted together with --apply.");
  }
}

async function main() {
  const bucket = getR2BucketName();
  validateOptions(bucket);
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("DATABASE_URL must point to the dedicated read-only cleanup database role.");
  const databaseUrl = new URL(connectionString);
  if (["prefer", "require", "verify-ca"].includes(databaseUrl.searchParams.get("sslmode") || "")) {
    databaseUrl.searchParams.set("sslmode", "verify-full");
  }
  const adapter = new PrismaPg({ connectionString: databaseUrl.toString() });
  const prisma = new PrismaClient({ adapter });

  try {
    // Verify complete cross-tenant visibility and absence of database write privileges
    // before even running a dry-run inventory. READ ONLY alone does not bypass RLS.
    await assertSafeReferenceReadRole(prisma);
    const client = getR2Client();
    const now = Date.now();
    const referencedKeys = await withReadOnlyTransaction(prisma, readReferencedKeys);
    const report = {
      mode: apply ? "apply" : "dry-run",
      bucket,
      minimumAgeHours: minAgeHours,
      maximumDeletes: maxDelete,
      scannedObjects: 0,
      oldAllowlistedObjects: 0,
      referencedObjects: 0,
      orphanCandidates: 0,
      deleted: 0,
      skippedAfterRecheck: 0,
      failed: 0,
    };
    let applyAttempts = 0;

    // Process each aged object as it arrives. Never retain the full bucket's
    // eligible-object list in memory; the database reference set is read-only.
    const inventory = await scanEligibleObjects(client, bucket, now, minAgeHours, async objects => {
      const candidates = objects.filter(object => !referencedKeys.has(object.Key));
      report.referencedObjects += objects.length - candidates.length;
      report.orphanCandidates += candidates.length;
      if (!apply || applyAttempts >= maxDelete || candidates.length === 0) return;

      // Recheck a bounded page batch in one fresh read-only transaction rather
      // than opening one database transaction per object.
      const toRecheck = candidates.slice(0, maxDelete - applyAttempts);
      applyAttempts += toRecheck.length;
      const freshReferences = await withReadOnlyTransaction(prisma, tx =>
        readReferencedKeys(tx, toRecheck.map(object => object.Key))
      );
      for (const object of toRecheck) {
        if (freshReferences.has(object.Key)) {
          report.skippedAfterRecheck += 1;
          continue;
        }
        try {
          await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: object.Key }));
          report.deleted += 1;
        } catch {
          report.failed += 1;
        }
      }
    });

    report.scannedObjects = inventory.scannedObjects;
    report.oldAllowlistedObjects = inventory.eligibleObjects;
    console.log(JSON.stringify(report, null, 2));
    if (!apply) {
      console.log("Dry run only. No R2 objects were changed.");
      return;
    }
    if (report.orphanCandidates > maxDelete) {
      console.log("Delete limit reached. Review the next dry-run report before another apply run.");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  // Never print request URLs, credentials, raw SQL, or provider response data.
  console.error("R2 orphan cleanup stopped safely:", error instanceof Error ? error.name : "UnknownError");
  process.exitCode = 1;
});
