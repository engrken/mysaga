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
    row.hasWritePrivileges === false &&
    row.ownsAnyUserRelation === false &&
    row.ownsAnyUserFunction === false &&
    row.ownsAnyUserType === false &&
    row.ownsAnyExtension === false &&
    row.canCreateInAnyUserSchema === false &&
    row.canExecuteSecurityDefinerFunction === false &&
    row.hasSequenceWritePrivileges === false
  );
}
