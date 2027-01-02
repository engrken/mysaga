import { createHash } from "node:crypto";

export const R2_ORPHAN_CLEANUP_MIN_AGE_HOURS = 168;

export const R2_ORPHAN_CLEANUP_PREFIXES = Object.freeze([
  "assignments/",
  "activity-materials/",
  "lms-lessons/",
  "quiz-responses/",
  "content-images/lms/",
  "content-images/activity/",
  "class-chat-messages/",
]);

export function isAllowedR2OrphanPrefix(key) {
  return typeof key === "string" &&
    R2_ORPHAN_CLEANUP_PREFIXES.some(prefix => key.startsWith(prefix));
}

export function isEligibleR2OrphanCandidate(object, nowMs, minAgeHours = R2_ORPHAN_CLEANUP_MIN_AGE_HOURS) {
  if (!object || !isAllowedR2OrphanPrefix(object.Key)) return false;
  if (!(object.LastModified instanceof Date) || !Number.isFinite(object.LastModified.getTime())) return false;
  if (!Number.isFinite(nowMs) || !Number.isFinite(minAgeHours) || minAgeHours < R2_ORPHAN_CLEANUP_MIN_AGE_HOURS) return false;
  const cutoff = nowMs - minAgeHours * 60 * 60 * 1000;
  return object.LastModified.getTime() <= cutoff;
}

export const R2_ORPHAN_CLEANUP_REFERENCE_TABLES = Object.freeze([
  "ClassActivityAttachment",
  "ActivitySubmission",
  "ActivitySubmissionFile",
  "LmsLessonAttachment",
  "ClassChatMessage",
  "LmsQuizResponse",
]);

export function isSafeR2CleanupDatabaseRole(expectedRole, rows) {
  if (typeof expectedRole !== "string" || !expectedRole.trim() || expectedRole !== expectedRole.trim()) return false;
  if (!Array.isArray(rows) || rows.length !== R2_ORPHAN_CLEANUP_REFERENCE_TABLES.length) return false;

  const actualTables = new Set(rows.map(row => row?.tableName));
  if (actualTables.size !== R2_ORPHAN_CLEANUP_REFERENCE_TABLES.length ||
      R2_ORPHAN_CLEANUP_REFERENCE_TABLES.some(table => !actualTables.has(table))) return false;

  return rows.every(row =>
    row?.roleName === expectedRole &&
    row.isSuperuser === false &&
    row.bypassesRls === true &&
    row.canCreateDatabase === false &&
    row.canCreateRoles === false &&
    row.canReplicate === false &&
    row.canLogin === true &&
    row.ownsDatabase === false &&
    row.canConnect === true &&
    row.ownsTable === false &&
    row.ownsSchema === false &&
    row.canCreateInSchema === false &&
    row.canCreateInDatabase === false &&
    row.canUseSchema === true &&
    row.hasNoGrantedRoles === true &&
    row.canSelect === true &&
    row.hasWritePrivileges === false
  );
}


/**
 * Bind the full orphan inventory and every destructive scope parameter to the
 * reviewed dry-run confirmation. The key-set accumulator is order-independent;
 * this final SHA-256 also binds the exact bucket, age threshold and batch cap.
 */
export function createR2CandidateDigest(input) {
  const bucket = typeof input?.bucket === "string" ? input.bucket.trim() : "";
  const minAgeHours = Number(input?.minAgeHours);
  const maxDelete = Number(input?.maxDelete);
  const candidateCount = Number(input?.candidateCount);
  const sum = typeof input?.candidateDigestSum === "string"
    ? input.candidateDigestSum.toLowerCase()
    : "";
  const xor = typeof input?.candidateDigestXor === "string"
    ? input.candidateDigestXor.toLowerCase()
    : "";
  const digestPart = /^[a-f0-9]{64}$/;

  if (!bucket || bucket.length > 255 ||
      !Number.isFinite(minAgeHours) ||
      minAgeHours < R2_ORPHAN_CLEANUP_MIN_AGE_HOURS ||
      !Number.isSafeInteger(maxDelete) || maxDelete < 1 || maxDelete > 1000 ||
      !Number.isSafeInteger(candidateCount) || candidateCount < 0 ||
      !digestPart.test(sum) || !digestPart.test(xor)) {
    throw new Error("Invalid R2 orphan candidate digest inputs.");
  }

  return createHash("sha256").update(JSON.stringify({
    algorithm: "saga-r2-orphan-candidates-v2",
    bucket,
    minimumAgeHours: minAgeHours,
    maximumDeletes: maxDelete,
    candidateCount,
    candidateDigestSum: sum,
    candidateDigestXor: xor,
  })).digest("hex");
}
