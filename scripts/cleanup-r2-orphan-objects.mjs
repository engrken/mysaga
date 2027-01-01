#!/usr/bin/env node
/**
 * Manual, dry-run-first R2 orphan inventory/cleanup.
 *
 * Default mode never deletes. Apply mode requires at least seven days of age,
 * an explicit bucket-name confirmation, a bounded delete count, and a fresh
 * database reference check immediately before each delete.
 */
import { createHash } from "node:crypto";
import "dotenv/config";
import { DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { getR2BucketName, getR2Client } from "../src/lib/r2.ts";
import {
  createR2CandidateDigest,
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
const confirmedCandidateDigest = getValue("--confirm-candidate-digest");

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

async function readReferencedKeysForKeys(tx, keys) {
  if (!Array.isArray(keys) || keys.length === 0) return new Set();
  const rows = await tx.$queryRawUnsafe(`
    SELECT DISTINCT refs."key"
    FROM (${REFERENCES_SQL}) AS refs
    WHERE refs."key" = ANY($1::text[])
  `, keys);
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
      (
        has_table_privilege(current_user, c.oid, 'INSERT') OR
        has_any_column_privilege(current_user, c.oid, 'INSERT') OR
        has_table_privilege(current_user, c.oid, 'UPDATE') OR
        has_any_column_privilege(current_user, c.oid, 'UPDATE') OR
        has_table_privilege(current_user, c.oid, 'DELETE') OR
        has_table_privilege(current_user, c.oid, 'TRUNCATE') OR
        has_table_privilege(current_user, c.oid, 'REFERENCES') OR
        has_any_column_privilege(current_user, c.oid, 'REFERENCES') OR
        has_table_privilege(current_user, c.oid, 'TRIGGER')
      ) AS "hasWritePrivileges"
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

async function isStillReferenced(prisma, key) {
  const rows = await withReadOnlyTransaction(prisma, tx => tx.$queryRawUnsafe(`
    SELECT EXISTS (
      SELECT 1 FROM (${REFERENCES_SQL}) AS refs WHERE refs."key" = $1
    ) AS "referenced"
  `, key));
  return rows[0]?.referenced === true;
}

async function scanEligibleObjects(client, bucket, now, prisma, candidateLimit) {
  // Retain only the current S3 page, its reference result set, and at most the
  // bounded apply batch. A large bucket must not create an unbounded in-memory
  // object list or a full copy of every database file reference.
  const inventory = {
    scannedObjects: 0,
    oldAllowlistedObjects: 0,
    referencedObjects: 0,
    orphanCandidates: 0,
    candidates: [],
  };
  let candidateDigestSum = 0n;
  let candidateDigestXor = 0n;
  const digestMask = (1n << 256n) - 1n;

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
      inventory.scannedObjects += contents.length;

      const eligible = contents.filter(object =>
        typeof object?.Key === "string" &&
        isEligibleR2OrphanCandidate(object, now, minAgeHours)
      );
      inventory.oldAllowlistedObjects += eligible.length;

      if (eligible.length > 0) {
        const keys = [...new Set(eligible.map(object => object.Key))];
        const referencedKeys = await withReadOnlyTransaction(prisma, tx =>
          readReferencedKeysForKeys(tx, keys)
        );

        for (const object of eligible) {
          if (referencedKeys.has(object.Key)) {
            inventory.referencedObjects += 1;
          } else {
            inventory.orphanCandidates += 1;
            const keyDigest = BigInt(`0x${createHash("sha256").update(object.Key).digest("hex")}`);
            candidateDigestSum = (candidateDigestSum + keyDigest) & digestMask;
            candidateDigestXor ^= keyDigest;
            if (inventory.candidates.length < candidateLimit) {
              inventory.candidates.push(object);
            }
          }
        }
      }

      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      if (page.IsTruncated && !continuationToken) {
        throw new Error("R2 returned a truncated page without a continuation token.");
      }
    } while (continuationToken);
  }

  inventory.candidateDigest = createR2CandidateDigest({
    bucket,
    minAgeHours,
    maxDelete,
    candidateCount: inventory.orphanCandidates,
    candidateDigestSum: candidateDigestSum.toString(16).padStart(64, "0"),
    candidateDigestXor: candidateDigestXor.toString(16).padStart(64, "0"),
  });
  return inventory;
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
  if (apply && noUploadWritesConfirmation !== "NO_ACTIVE_UPLOAD_WRITES") {
    throw new Error("Apply mode requires --confirm-no-upload-writes=NO_ACTIVE_UPLOAD_WRITES after upload/attachment writes are paused.");
  }
  if (apply && !/^[a-f0-9]{64}$/.test(confirmedCandidateDigest ?? "")) {
    throw new Error("Apply mode requires --confirm-candidate-digest with the SHA-256 digest from a reviewed dry run.");
  }
  if (!apply && (confirmedBucket || noUploadWritesConfirmation || confirmedCandidateDigest)) {
    throw new Error("Destructive confirmations are only accepted together with --apply.");
  }
}

async function main() {
  const bucket = getR2BucketName();
  validateOptions(bucket);
  // Intentionally require a dedicated maintenance URL. Never fall back to the
  // application's DATABASE_URL or a primary Prisma URL.
  const connectionString = process.env.R2_CLEANUP_DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("R2_CLEANUP_DATABASE_URL must point to the dedicated read-only cleanup database role.");
  }
  const databaseUrl = new URL(connectionString);
  databaseUrl.searchParams.set("sslmode", "verify-full");
  const adapter = new PrismaPg({ connectionString: databaseUrl.toString() });
  const prisma = new PrismaClient({ adapter });

  try {
    // Verify complete cross-tenant visibility and absence of database write privileges
    // before even running a dry-run inventory. READ ONLY alone does not bypass RLS.
    await assertSafeReferenceReadRole(prisma);
    const client = getR2Client();
    const now = Date.now();
    const inventory = await scanEligibleObjects(
      client, bucket, now, prisma, apply ? maxDelete : 0
    );

    const report = {
      mode: apply ? "apply" : "dry-run",
      bucket,
      minimumAgeHours: minAgeHours,
      maximumDeletes: maxDelete,
      scannedObjects: inventory.scannedObjects,
      oldAllowlistedObjects: inventory.oldAllowlistedObjects,
      referencedObjects: inventory.referencedObjects,
      orphanCandidates: inventory.orphanCandidates,
      candidateDigest: inventory.candidateDigest,
      deleted: 0,
      skippedAfterRecheck: 0,
      failed: 0,
    };

    if (!apply) {
      console.log(JSON.stringify(report, null, 2));
      console.log("Dry run only. No R2 objects were changed.");
      return;
    }

    if (inventory.candidateDigest !== confirmedCandidateDigest) {
      console.log(JSON.stringify(report, null, 2));
      console.error("R2 orphan candidate digest mismatch; no objects were deleted.");
      throw new Error("candidate-digest-mismatch");
    }

    for (const object of inventory.candidates) {
      const key = object.Key;
      if (await isStillReferenced(prisma, key)) {
        report.skippedAfterRecheck += 1;
        continue;
      }
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
        report.deleted += 1;
      } catch {
        report.failed += 1;
      }
    }

    console.log(JSON.stringify(report, null, 2));
    if (report.failed > 0) {
      process.exitCode = 1;
      console.error("One or more R2 orphan deletions failed; review the partial result before continuing.");
    }
    if (inventory.orphanCandidates > maxDelete) {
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
