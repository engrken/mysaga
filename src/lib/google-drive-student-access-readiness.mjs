function hasVerifiedIdentity(identity, schoolId) {
  return Boolean(
    identity &&
    identity.schoolId === schoolId &&
    typeof identity.googleSubject === "string" &&
    identity.googleSubject.trim() &&
    typeof identity.googleEmail === "string" &&
    identity.googleEmail.trim() &&
    identity.emailVerifiedAt
  );
}

/**
 * Aggregate current active-enrollment and verified Google identity coverage
 * for classes that reference Drive file attachments. Never returns identifiers
 * or email addresses and never performs a Drive API operation.
 */
export function summarizeGoogleDriveStudentAccessReadiness(attachmentRows, enrollmentRows, schoolId) {
  const fileSubjects = new Map();
  const classMetadata = new Map();

  for (const row of Array.isArray(attachmentRows) ? attachmentRows : []) {
    const fileId = typeof row?.fileId === "string" ? row.fileId.trim() : "";
    const subjectId = typeof row?.subjectId === "string" ? row.subjectId.trim() : "";
    if (!fileId || !subjectId) continue;

    if (!fileSubjects.has(fileId)) fileSubjects.set(fileId, new Set());
    fileSubjects.get(fileId).add(subjectId);

    if (!classMetadata.has(subjectId)) {
      classMetadata.set(subjectId, {
        classLabel: [row.subject?.code, row.subject?.title].filter(Boolean).join(" — ") || "FCU class",
        students: new Map()
      });
    }
  }

  let activeEnrollmentRows = 0;
  const allStudents = new Map();

  for (const row of Array.isArray(enrollmentRows) ? enrollmentRows : []) {
    const subjectId = typeof row?.subjectId === "string" ? row.subjectId : "";
    const studentUserId = typeof row?.studentUserId === "string" ? row.studentUserId : "";
    const group = classMetadata.get(subjectId);
    if (!group || !studentUserId) continue;

    activeEnrollmentRows += 1;
    const verified = hasVerifiedIdentity(row.student?.googleIdentity, schoolId);
    group.students.set(studentUserId, Boolean(group.students.get(studentUserId) || verified));
    allStudents.set(studentUserId, Boolean(allStudents.get(studentUserId) || verified));
  }

  let studentsWithVerifiedGoogleIdentity = 0;
  for (const verified of allStudents.values()) {
    if (verified) studentsWithVerifiedGoogleIdentity += 1;
  }

  const distinctActiveStudents = allStudents.size;
  const studentsMissingVerifiedGoogleIdentity =
    Math.max(0, distinctActiveStudents - studentsWithVerifiedGoogleIdentity);
  const distinctDriveFiles = fileSubjects.size;
  const classes = [...classMetadata.values()]
    .map((group) => {
      let verifiedGoogleIdentities = 0;
      for (const verified of group.students.values()) {
        if (verified) verifiedGoogleIdentities += 1;
      }
      const activeStudents = group.students.size;
      return {
        classLabel: group.classLabel,
        activeStudents,
        verifiedGoogleIdentities,
        missingVerifiedGoogleIdentities: Math.max(0, activeStudents - verifiedGoogleIdentities)
      };
    })
    .sort((left, right) => left.classLabel.localeCompare(right.classLabel));

  let status = "IDENTITIES_COMPLETE_ACCESS_NOT_YET_VERIFIED";
  if (distinctDriveFiles === 0) status = "NO_FILE_REFERENCES";
  else if (distinctActiveStudents === 0) status = "NO_ACTIVE_ENROLLMENTS";
  else if (studentsMissingVerifiedGoogleIdentity > 0) status = "BLOCKED_MISSING_VERIFIED_IDENTITIES";

  return {
    status,
    distinctDriveFiles,
    referencedClassCount: classMetadata.size,
    activeEnrollmentRows,
    distinctActiveStudents,
    studentsWithVerifiedGoogleIdentity,
    studentsMissingVerifiedGoogleIdentity,
    readyForRestrictedGrantProvisioning:
      distinctDriveFiles > 0 &&
      distinctActiveStudents > 0 &&
      studentsMissingVerifiedGoogleIdentity === 0,
    publicPermissionRemovalAllowed: false,
    classes
  };
}
