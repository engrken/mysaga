import { withSchoolContextTransaction } from "@/lib/tenant-context";
import { googleChatAccessToken, googleChatRequest, syncGoogleChatEnrollment } from "@/lib/google-chat";
import { GOOGLE_CHAT_ADMIN_SCOPES, hasGoogleChatScopes, hasApprovedGoogleChatScopes } from "@/lib/google-chat-scopes";
import { DEMO_SCHOOL_ID } from "@/lib/demo-access";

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
  if (schoolId === DEMO_SCHOOL_ID) return empty;

  const snapshot = await withSchoolContextTransaction(schoolId, async transaction => {
    const owner = await transaction.subject.findFirst({
      where: { id: subjectId, schoolId },
      select: { teacherId: true }
    });
    if (!owner) return null;

    const teacher = await transaction.user.findFirst({
      where: { id: owner.teacherId, schoolId, role: "TEACHER", disabledAt: null },
      select: { id: true }
    });
    if (!teacher) return null;

    const where = {
      subjectId,
      subject: { schoolId, teacherId: owner.teacherId },
      studentUserId: { not: null },
      student: { is: { schoolId, role: "STUDENT" as const } }
    };
    const [totalRoster, eligibleRoster, linkedGoogleRoster, pending] = await Promise.all([
      transaction.enrollment.count({
        where: { subjectId, subject: { schoolId, teacherId: owner.teacherId } }
      }),
      transaction.enrollment.count({
        where: {
          ...where,
          student: { is: { schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null } }
        }
      }),
      transaction.enrollment.count({
        where: {
          ...where,
          student: {
            is: {
              schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null,
              googleIdentity: { is: { schoolId } }
            }
          }
        }
      }),
      transaction.enrollment.findMany({
        where: {
          ...where,
          student: {
            is: {
              schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null,
              googleIdentity: { is: { schoolId } }
            }
          },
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
    return { totalRoster, eligibleRoster, linkedGoogleRoster, pending, ownerTeacherId: owner.teacherId };
  });
  if (!snapshot) return empty;

  let synced = 0;
  let failed = 0;
  for (let offset = 0; offset < snapshot.pending.length; offset += 5) {
    const results = await Promise.all(
      snapshot.pending.slice(offset, offset + 5).map(item => syncGoogleChatEnrollment(item.id, schoolId))
    );
    for (const result of results) {
      if (result.synced) synced += 1;
      else if (result.reason !== "not-configured" &&
          result.reason !== "teacher-not-connected" &&
          result.reason !== "space-deleted") failed += 1;
    }
  }

  const remaining = await withSchoolContextTransaction(schoolId, transaction =>
    transaction.enrollment.count({
      where: {
        subjectId,
        subject: { schoolId, teacherId: snapshot.ownerTeacherId },
        studentUserId: { not: null },
        student: {
          is: {
            schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null,
            googleIdentity: { is: { schoolId } }
          }
        },
        OR: [
          { googleChatMembership: { is: null } },
          { googleChatMembership: { is: { status: { in: ["PENDING", "FAILED"] } } } }
        ]
      }
    })
  );

  return {
    totalRoster: snapshot.totalRoster,
    processed: snapshot.pending.length,
    synced,
    failed,
    remaining,
    missingVerifiedAccounts: Math.max(0, snapshot.totalRoster - snapshot.eligibleRoster),
    missingGoogleAccounts: Math.max(0, snapshot.eligibleRoster - snapshot.linkedGoogleRoster)
  };
}

export async function provisionGoogleChatSpaceForSubject(input: {
  schoolId: string;
  teacherId: string;
  subjectId: string;
}) {
  if (input.schoolId === DEMO_SCHOOL_ID) return { provisioned: false as const, reason: "demo-school" };

  const snapshot = await withSchoolContextTransaction(input.schoolId, async transaction => {
    const subject = await transaction.subject.findFirst({
      where: { id: input.subjectId, schoolId: input.schoolId, teacherId: input.teacherId },
      select: {
        id: true,
        code: true,
        title: true,
        googleChatSpace: { select: { spaceName: true, displayName: true, spaceUri: true } }
      }
    });
    if (!subject) return { kind: "missing-subject" as const };

    const teacher = await transaction.user.findFirst({
      where: { id: input.teacherId, schoolId: input.schoolId, role: "TEACHER", disabledAt: null },
      select: { id: true }
    });
    if (!teacher) return { kind: "teacher-unavailable" as const };
    if (subject.googleChatSpace) return { kind: "existing" as const, space: subject.googleChatSpace };

    const connection = await transaction.googleChatConnection.findUnique({
      where: { schoolId_teacherId: { schoolId: input.schoolId, teacherId: input.teacherId } }
    });
    if (!connection) return { kind: "teacher-not-connected" as const };
    if (!hasApprovedGoogleChatScopes(connection.scopes) ||
        !hasGoogleChatScopes(connection.scopes, GOOGLE_CHAT_ADMIN_SCOPES)) {
      return { kind: "reconnect-required" as const };
    }
    return { kind: "ready" as const, subject, connection };
  });

  if (snapshot.kind === "missing-subject") return { provisioned: false as const, reason: "class-not-found" };
  if (snapshot.kind === "teacher-unavailable") return { provisioned: false as const, reason: "teacher-unavailable" };
  if (snapshot.kind === "existing") return { provisioned: true as const, existing: true, space: snapshot.space };
  if (snapshot.kind === "teacher-not-connected") return { provisioned: false as const, reason: "teacher-not-connected" };
  if (snapshot.kind === "reconnect-required") return { provisioned: false as const, reason: "reconnect-required" };

  try {
    const token = await googleChatAccessToken(snapshot.connection);
    const displayName = `${snapshot.subject.code} — ${snapshot.subject.title}`.slice(0, 100);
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

    // Persist the provider-created Space only after the API call has completed.
    const space = await withSchoolContextTransaction(input.schoolId, transaction =>
      transaction.googleChatSpace.create({
        data: {
          schoolId: input.schoolId,
          subjectId: snapshot.subject.id,
          teacherId: input.teacherId,
          spaceName: remote.name,
          displayName: remote.displayName || displayName,
          spaceUri: remote.spaceUri || null,
          externalUserAllowed
        },
        select: { spaceName: true, displayName: true, spaceUri: true, externalUserAllowed: true }
      })
    );

    let rosterSync: RosterSyncSummary | null = null;
    try {
      rosterSync = await syncGoogleChatSubjectRoster(snapshot.subject.id, input.schoolId);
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

export async function syncGoogleChatMembershipsForStudent(input: { studentId: string; schoolId: string }) {
  if (input.schoolId === DEMO_SCHOOL_ID) return { processed: 0, synced: 0, failed: 0, remaining: 0 };
  const enrollments = await withSchoolContextTransaction(input.schoolId, transaction =>
    transaction.enrollment.findMany({
      where: {
        studentUserId: input.studentId,
        student: {
          is: {
            schoolId: input.schoolId,
            role: "STUDENT",
            emailVerifiedAt: { not: null },
            disabledAt: null
          }
        },
        subject: { schoolId: input.schoolId, googleChatSpace: { isNot: null } },
        OR: [
          { googleChatMembership: { is: null } },
          { googleChatMembership: { is: { status: { in: ["PENDING", "FAILED"] } } } }
        ]
      },
      select: { id: true },
      orderBy: { createdAt: "asc" },
      take: 30
    })
  );
  let synced = 0;
  let failed = 0;
  for (let offset = 0; offset < enrollments.length; offset += 5) {
    const results = await Promise.all(
      enrollments.slice(offset, offset + 5).map(item => syncGoogleChatEnrollment(item.id, input.schoolId))
    );
    for (const result of results) {
      if (result.synced) synced += 1;
      else if (result.reason !== "missing-google-identity" &&
          result.reason !== "not-configured" &&
          result.reason !== "teacher-not-connected" &&
          result.reason !== "space-deleted") failed += 1;
    }
  }
  return {
    processed: enrollments.length,
    synced,
    failed,
    remaining: Math.max(0, enrollments.length - synced - failed)
  };
}
