export type GoogleDriveStudentAccessReadinessStatus =
  | "NO_FILE_REFERENCES"
  | "NO_ACTIVE_ENROLLMENTS"
  | "BLOCKED_MISSING_VERIFIED_IDENTITIES"
  | "IDENTITIES_COMPLETE_ACCESS_NOT_YET_VERIFIED";

export type GoogleDriveStudentAccessReadiness = {
  status: GoogleDriveStudentAccessReadinessStatus;
  distinctDriveFiles: number;
  referencedClassCount: number;
  activeEnrollmentRows: number;
  distinctActiveStudents: number;
  studentsWithVerifiedGoogleIdentity: number;
  studentsMissingVerifiedGoogleIdentity: number;
  readyForRestrictedGrantProvisioning: boolean;
  publicPermissionRemovalAllowed: false;
  classes: Array<{
    classLabel: string;
    activeStudents: number;
    verifiedGoogleIdentities: number;
    missingVerifiedGoogleIdentities: number;
  }>;
};

export function summarizeGoogleDriveStudentAccessReadiness(
  attachmentRows: Array<{
    fileId?: string | null;
    subjectId?: string | null;
    subject?: { code?: string | null; title?: string | null } | null;
  }>,
  enrollmentRows: Array<{
    subjectId?: string | null;
    studentUserId?: string | null;
    student?: {
      googleIdentity?: {
        schoolId?: string | null;
        googleSubject?: string | null;
        googleEmail?: string | null;
        emailVerifiedAt?: Date | string | null;
      } | null;
    } | null;
  }>,
  schoolId: string
): GoogleDriveStudentAccessReadiness;
