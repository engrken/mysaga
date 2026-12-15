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
 * Aggregate active roster and verified Google identity coverage for classes
 * that reference Drive file attachments. A roster row without a SAGA account
 * remains a blocker; this helper never returns identifiers or email addresses.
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
        members: new Map()
      });
    }
  }

  let activeEnrollmentRows = 0;
  const allRosterMembers = new Map();

  for (const row of Array.isArray(enrollmentRows) ? enrollmentRows : []) {
    const subjectId = typeof row?.subjectId === "string" ? row.subjectId : "";
    const studentUserId = typeof row?.studentUserId === "string" && row.studentUserId
      ? row.studentUserId
      : null;
    const enrollmentId = typeof row?.enrollmentId === "string" ? row.enrollmentId : "";
    const group = classMetadata.get(subjectId);
    const memberKey = studentUserId ? "user:" + studentUserId : (enrollmentId ? "enrollment:" + enrollmentId : "");
    if (!group || !memberKey) continue;

    activeEnrollmentRows += 1;
    const hasPortalAccount = Boolean(studentUserId);
    const verified = hasPortalAccount && hasVerifiedIdentity(row.student?.googleIdentity, schoolId);
    const previousClassMember = group.members.get(memberKey) || { hasPortalAccount: false, verified: false };
    const classMember = {
      hasPortalAccount: previousClassMember.hasPortalAccount || hasPortalAccount,
      verified: previousClassMember.verified || verified
    };
    group.members.set(memberKey, classMember);

    const previousMember = allRosterMembers.get(memberKey) || { hasPortalAccount: false, verified: false };
    allRosterMembers.set(memberKey, {
      hasPortalAccount: previousMember.hasPortalAccount || hasPortalAccount,
      verified: previousMember.verified || verified
    });
  }

  let studentsWithVerifiedGoogleIdentity = 0;
  let rosterEntriesWithoutPortalAccount = 0;
  for (const member of allRosterMembers.values()) {
    if (member.verified) studentsWithVerifiedGoogleIdentity += 1;
    if (!member.hasPortalAccount) rosterEntriesWithoutPortalAccount += 1;
  }

  const distinctActiveRosterMembers = allRosterMembers.size;
  const studentsMissingVerifiedGoogleIdentity =
    Math.max(0, distinctActiveRosterMembers - studentsWithVerifiedGoogleIdentity);
  const distinctDriveFiles = fileSubjects.size;
  const classes = [...classMetadata.values()]
    .map((group) => {
      let verifiedGoogleIdentities = 0;
      let rosterEntriesWithoutPortalAccount = 0;
      for (const member of group.members.values()) {
        if (member.verified) verifiedGoogleIdentities += 1;
        if (!member.hasPortalAccount) rosterEntriesWithoutPortalAccount += 1;
      }
      const activeRosterEntries = group.members.size;
      return {
        classLabel: group.classLabel,
        activeRosterEntries,
        verifiedGoogleIdentities,
        missingVerifiedGoogleIdentities: Math.max(0, activeRosterEntries - verifiedGoogleIdentities),
        rosterEntriesWithoutPortalAccount
      };
    })
    .sort((left, right) => left.classLabel.localeCompare(right.classLabel));

  let status = "IDENTITIES_COMPLETE_ACCESS_NOT_YET_VERIFIED";
  if (distinctDriveFiles === 0) status = "NO_FILE_REFERENCES";
  else if (distinctActiveRosterMembers === 0) status = "NO_ACTIVE_ENROLLMENTS";
  else if (studentsMissingVerifiedGoogleIdentity > 0) status = "BLOCKED_MISSING_VERIFIED_IDENTITIES";

  return {
    status,
    distinctDriveFiles,
    referencedClassCount: classMetadata.size,
    activeEnrollmentRows,
    distinctActiveRosterMembers,
    studentsWithVerifiedGoogleIdentity,
    studentsMissingVerifiedGoogleIdentity,
    rosterEntriesWithoutPortalAccount,
    readyForRestrictedGrantProvisioning:
      distinctDriveFiles > 0 &&
      distinctActiveRosterMembers > 0 &&
      studentsMissingVerifiedGoogleIdentity === 0 &&
      rosterEntriesWithoutPortalAccount === 0,
    publicPermissionRemovalAllowed: false,
    classes
  };
}
