import { prisma } from "@/lib/prisma";
import { googleChatAccessToken, googleChatRequest, syncGoogleChatEnrollment } from "@/lib/google-chat";
import { GOOGLE_CHAT_ADMIN_SCOPES, hasGoogleChatScopes, hasApprovedGoogleChatScopes } from "@/lib/google-chat-scopes";
import { getCommunicationsUatUserIds, isCommunicationsUatEnabledForUser, isCommunicationsUatFeatureEnabled } from "@/lib/communications-uat";

async function isUatTeacher(schoolId: string, teacherId: string) {
  if (!isCommunicationsUatFeatureEnabled()) return false;
  const teacher = await prisma.user.findFirst({
    where: { id: teacherId, schoolId, role: "TEACHER" },
    select: { id: true, schoolId: true, role: true }
  });
  return isCommunicationsUatEnabledForUser(teacher);
}

type RosterSyncSummary = {
  totalRoster: number;
  processed: number;
  synced: number;
  failed: number;
  remaining: number;
  missingVerifiedAccounts: number;
  missingGoogleAccounts: number;
};

export async function syncGoogleChatSubjectRoster(subjectId: string, schoolId: string): Promise<RosterSyncSummary> {
  const empty: RosterSyncSummary = {
    totalRoster: 0, processed: 0, synced: 0, failed: 0, remaining: 0,
    missingVerifiedAccounts: 0, missingGoogleAccounts: 0
  };
  if (!isCommunicationsUatFeatureEnabled()) return empty;
  const owner = await prisma.subject.findFirst({
    where: { id: subjectId, schoolId },
    select: { teacherId: true }
  });
  if (!owner || !(await isUatTeacher(schoolId, owner.teacherId))) return empty;
  const cohortStudentIds = getCommunicationsUatUserIds();
  if (!cohortStudentIds.length) return empty;
  // Only measure and process linked SAGA student accounts explicitly approved
  // for this UAT cohort. Other enrolled students are intentionally out of scope.
  const where = {
    subjectId,
    subject: { schoolId },
    studentUserId: { in: cohortStudentIds },
    student: { is: { schoolId, role: "STUDENT" as const } }
  };
  const [totalRoster, eligibleRoster, linkedGoogleRoster, pending] = await Promise.all([
    prisma.enrollment.count({ where }),
    prisma.enrollment.count({
      where: {
        ...where,
        student: { is: { schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null } }
      }
    }),
    prisma.enrollment.count({
      where: {
        ...where,
        student: { is: { schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null, googleIdentity: { is: { schoolId } } } }
      }
    }),
    prisma.enrollment.findMany({
      where: {
        ...where,
        student: { is: { schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null, googleIdentity: { is: { schoolId } } } },
        OR: [
          { googleChatMembership: { is: null } },
          { googleChatMembership: { is: { status: { in: ["PENDING", "FAILED"] } } } }
        ]
      },
      select: { id: true },
      orderBy: { createdAt: "asc" },
      take: 25
    })
  ]);
  let synced = 0;
  let failed = 0;
  for (let offset = 0; offset < pending.length; offset += 5) {
    const results = await Promise.all(pending.slice(offset, offset + 5).map(item => syncGoogleChatEnrollment(item.id, schoolId)));
    for (const result of results) {
      if (result.synced) synced += 1;
      else if (result.reason !== "not-configured" && result.reason !== "teacher-not-connected" && result.reason !== "space-deleted") failed += 1;
    }
  }
  const remaining = await prisma.enrollment.count({
    where: {
      ...where,
      student: { is: { schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null, googleIdentity: { is: { schoolId } } } },
      OR: [
        { googleChatMembership: { is: null } },
        { googleChatMembership: { is: { status: { in: ["PENDING", "FAILED"] } } } }
      ]
    }
  });
  return {
    totalRoster,
    processed: pending.length,
    synced,
    failed,
    remaining,
    missingVerifiedAccounts: Math.max(0, totalRoster - eligibleRoster),
    missingGoogleAccounts: Math.max(0, eligibleRoster - linkedGoogleRoster)
  };
}

/**
 * Best-effort provisioning for a newly created SAGA class. A missing Google
 * connection, missing scope, or provider outage never blocks class creation.
 */
export async function provisionGoogleChatSpaceForSubject(input: {
  schoolId: string;
  teacherId: string;
  subjectId: string;
}) {
  if (!(await isUatTeacher(input.schoolId, input.teacherId))) {
    return { provisioned: false as const, reason: "not-in-uat-cohort" };
  }
  const subject = await prisma.subject.findFirst({
    where: { id: input.subjectId, schoolId: input.schoolId, teacherId: input.teacherId },
    select: { id: true, code: true, title: true, googleChatSpace: { select: { spaceName: true, displayName: true, spaceUri: true } } }
  });
  if (!subject) return { provisioned: false as const, reason: "class-not-found" };
  if (subject.googleChatSpace) return { provisioned: true as const, existing: true, space: subject.googleChatSpace };
  const connection = await prisma.googleChatConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: input.schoolId, teacherId: input.teacherId } }
  });
  if (!connection) return { provisioned: false as const, reason: "teacher-not-connected" };
  if (!hasApprovedGoogleChatScopes(connection.scopes) || !hasGoogleChatScopes(connection.scopes, GOOGLE_CHAT_ADMIN_SCOPES)) {
    return { provisioned: false as const, reason: "reconnect-required" };
  }

  try {
    const token = await googleChatAccessToken(connection);
    const displayName = `${subject.code} — ${subject.title}`.slice(0, 100);
    type ChatSpace = { name: string; displayName?: string; spaceUri?: string; externalUserAllowed?: boolean };
    let remote: ChatSpace;
    let consumerAccountDefaultSharing = false;
    try {
      remote = await googleChatRequest<ChatSpace>(token, "spaces", {
        method: "POST",
        body: JSON.stringify({ spaceType: "SPACE", displayName, externalUserAllowed: true })
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!/credential used in the request can't be used to create a space/i.test(message)) throw error;
      remote = await googleChatRequest<ChatSpace>(token, "spaces", {
        method: "POST",
        body: JSON.stringify({ spaceType: "SPACE", displayName })
      });
      consumerAccountDefaultSharing = true;
    }
    const externalUserAllowed = remote.externalUserAllowed === true ||
      (consumerAccountDefaultSharing && remote.externalUserAllowed == null);
    if (!remote.name || !externalUserAllowed) {
      return { provisioned: false as const, reason: "external-users-not-allowed" };
    }
    const space = await prisma.googleChatSpace.create({
      data: {
        schoolId: input.schoolId,
        subjectId: subject.id,
        teacherId: input.teacherId,
        spaceName: remote.name,
        displayName: remote.displayName || displayName,
        spaceUri: remote.spaceUri || null,
        externalUserAllowed
      },
      select: { spaceName: true, displayName: true, spaceUri: true, externalUserAllowed: true }
    });
    let rosterSync: RosterSyncSummary | null = null;
    try {
      rosterSync = await syncGoogleChatSubjectRoster(subject.id, input.schoolId);
    } catch (error) {
      console.warn("Google Chat Space was created but automatic roster invitations need a manual retry:", error);
    }
    return { provisioned: true as const, existing: false, space, rosterSync };
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 300) : "Google Chat Space provisioning failed.";
    console.error("Best-effort Google Chat class Space provisioning failed:", reason);
    return { provisioned: false as const, reason: "provider-unavailable" };
  }
}

/**
 * When a student links or signs in with a verified Google identity after class
 * enrollment, retry only pending/failed memberships for their existing SAGA
 * enrollments that already have a linked teacher-owned Space.
 */
export async function syncGoogleChatMembershipsForStudent(input: { studentId: string; schoolId: string }) {
  if (!isCommunicationsUatEnabledForUser({ id: input.studentId, schoolId: input.schoolId, role: "STUDENT" })) {
    return { processed: 0, synced: 0, failed: 0, remaining: 0 };
  }
  const enrollments = await prisma.enrollment.findMany({
    where: {
      studentUserId: input.studentId,
      subject: { schoolId: input.schoolId, googleChatSpace: { isNot: null } },
      OR: [
        { googleChatMembership: { is: null } },
        { googleChatMembership: { is: { status: { in: ["PENDING", "FAILED"] } } } }
      ]
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: 30
  });
  let synced = 0;
  let failed = 0;
  for (let offset = 0; offset < enrollments.length; offset += 5) {
    const results = await Promise.all(enrollments.slice(offset, offset + 5).map(item => syncGoogleChatEnrollment(item.id, input.schoolId)));
    for (const result of results) {
      if (result.synced) synced += 1;
      else if (result.reason !== "missing-google-identity" && result.reason !== "not-configured" && result.reason !== "teacher-not-connected" && result.reason !== "space-deleted") failed += 1;
    }
  }
  return { processed: enrollments.length, synced, failed, remaining: Math.max(0, enrollments.length - synced - failed) };
}

