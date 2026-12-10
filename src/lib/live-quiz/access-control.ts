export type LiveQuizTeacherPrincipal = {
  id: string;
  role: string;
  schoolId: string;
  isDemo?: boolean;
};

export type LiveQuizStudentPrincipal = {
  id: string;
  role: string;
  schoolId: string;
  isDemo?: boolean;
};

export type LiveQuizStudentParticipantStatus = string;

export type LiveQuizStudentAccessFailure = {
  allowed: false;
  status: 403 | 404 | 423;
  reason: "DEMO_ACCOUNT" | "TENANT_MISMATCH" | "NOT_ENROLLED" | "NOT_JOINED";
};

export type LiveQuizStudentAccessResult =
  | { allowed: true }
  | LiveQuizStudentAccessFailure;

/**
 * Authorize the owning teacher before allowing host-only operations.
 * Pass the subject school when it is available to also guard inconsistent relations.
 */
export function canTeacherHostLiveQuizSession(
  teacher: LiveQuizTeacherPrincipal,
  resource: {
    schoolId: string;
    hostTeacherId: string;
    subjectSchoolId?: string;
  }
): boolean {
  return teacher.role === "TEACHER" &&
    !teacher.isDemo &&
    teacher.id === resource.hostTeacherId &&
    teacher.schoolId === resource.schoolId &&
    (!resource.subjectSchoolId || resource.subjectSchoolId === teacher.schoolId);
}

/**
 * Shared student policy for joining, replay, answers, presence and leaving.
 * Enrollment and participant requirements are explicit so a student can still
 * leave their own participant row after becoming unenrolled.
 */
export function authorizeLiveQuizStudentSession(input: {
  student: LiveQuizStudentPrincipal;
  sessionSchoolId: string;
  subjectSchoolId: string;
  enrolled: boolean;
  participantStatus?: LiveQuizStudentParticipantStatus | null;
  requireEnrollment?: boolean;
  participantAccess?: "none" | "existing" | "active";
}): LiveQuizStudentAccessResult {
  const {
    student,
    sessionSchoolId,
    subjectSchoolId,
    enrolled,
    participantStatus = null,
    requireEnrollment = true,
    participantAccess = "active"
  } = input;

  if (student.isDemo) {
    return { allowed: false, status: 423, reason: "DEMO_ACCOUNT" };
  }

  if (student.schoolId !== sessionSchoolId || student.schoolId !== subjectSchoolId) {
    return { allowed: false, status: 404, reason: "TENANT_MISMATCH" };
  }

  if (requireEnrollment && !enrolled) {
    return { allowed: false, status: 403, reason: "NOT_ENROLLED" };
  }

  if (participantAccess === "existing" && !participantStatus) {
    return { allowed: false, status: 403, reason: "NOT_JOINED" };
  }

  if (participantAccess === "active" && (!participantStatus || participantStatus === "LEFT")) {
    return { allowed: false, status: 403, reason: "NOT_JOINED" };
  }

  return { allowed: true };
}
