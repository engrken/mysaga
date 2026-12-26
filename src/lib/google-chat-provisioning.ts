import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { googleChatAccessToken, googleChatRequest, syncGoogleChatEnrollment } from "@/lib/google-chat";
import { GOOGLE_CHAT_ADMIN_SCOPES, hasGoogleChatScopes, hasApprovedGoogleChatScopes } from "@/lib/google-chat-scopes";
import { DEMO_SCHOOL_ID } from "@/lib/demo-access";
import type { Prisma } from "@/generated/prisma/client";

type RosterSyncSummary = {
  totalRoster: number;
  processed: number;
  synced: number;
  failed: number;
  remaining: number;
  missingVerifiedAccounts: number;
  missingGoogleAccounts: number;
};

function teacherPrincipal(schoolId: string, teacherId: string) {
  return { id: teacherId, schoolId, role: "TEACHER" as const };
}

export async function syncGoogleChatSubjectRoster(
  subjectId: string,
  schoolId: string,
  teacherId: string
): Promise<RosterSyncSummary> {
  const empty: RosterSyncSummary = {
    totalRoster: 0, processed: 0, synced: 0, failed: 0, remaining: 0,
    missingVerifiedAccounts: 0, missingGoogleAccounts: 0
  };
  if (schoolId === DEMO_SCHOOL_ID) return empty;

  const prepared = await withSchoolPrincipalContextTransaction(
    teacherPrincipal(schoolId, teacherId),
    async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, schoolId, teacherId },
        select: { id: true }
      });
      if (!subject) return { kind: "unavailable" as const };

      const baseWhere = {
        subjectId,
        subject: { schoolId, teacherId },
        studentUserId: { not: null },
        student: { is: { schoolId, role: "STUDENT" as const } }
      };
      const eligibleWhere = {
        ...baseWhere,
        student: { is: { schoolId, role: "STUDENT" as const, emailVerifiedAt: { not: null }, disabledAt: null } }
      };
      const linkedWhere = {
        ...baseWhere,
        student: {
          is: {
            schoolId,
            role: "STUDENT" as const,
            emailVerifiedAt: { not: null },
            disabledAt: null,
            googleIdentity: { is: { schoolId } }
          }
        }
      };
      const pendingWhere: Prisma.EnrollmentWhereInput = {
        ...linkedWhere,
        OR: [
          { googleChatMembership: { is: null } },
          { googleChatMembership: { is: { status: { in: ["PENDING", "FAILED"] } } } }
        ]
      };
      const [totalRoster, eligibleRoster, linkedGoogleRoster, pending] = await Promise.all([
        tx.enrollment.count({ where: { subjectId, subject: { schoolId, teacherId } } }),
        tx.enrollment.count({ where: eligibleWhere }),
        tx.enrollment.count({ where: linkedWhere }),
        tx.enrollment.findMany({
          where: pendingWhere,
          select: { id: true },
          orderBy: { createdAt: "asc" },
          take: 25
        })
      ]);
      return {
        kind: "ready" as const,
        totalRoster,
        eligibleRoster,
        linkedGoogleRoster,
        pending
      };
    }
  ).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unavailable" as const };
    throw cause;
  });

  if (prepared.kind !== "ready") return empty;

  let synced = 0;
  let failed = 0;
  for (let offset = 0; offset < prepared.pending.length; offset += 5) {
    const results = await Promise.all(
      prepared.pending.slice(offset, offset + 5).map(item =>
        syncGoogleChatEnrollment(item.id, schoolId, teacherId)
      )
    );
    for (const result of results) {
      if (result.synced) synced += 1;
      else if (
        result.reason !== "not-configured" &&
        result.reason !== "teacher-not-connected" &&
        result.reason !== "space-deleted"
      ) failed += 1;
    }
  }

  const remaining = await withSchoolPrincipalContextTransaction(
    teacherPrincipal(schoolId, teacherId),
    async tx => tx.enrollment.count({
      where: {
        subjectId,
        subject: { schoolId, teacherId },
        studentUserId: { not: null },
        student: {
          is: {
            schoolId,
            role: "STUDENT",
            emailVerifiedAt: { not: null },
            disabledAt: null,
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
    totalRoster: prepared.totalRoster,
    processed: prepared.pending.length,
    synced,
    failed,
    remaining,
    missingVerifiedAccounts: Math.max(0, prepared.totalRoster - prepared.eligibleRoster),
    missingGoogleAccounts: Math.max(0, prepared.eligibleRoster - prepared.linkedGoogleRoster)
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
  if (input.schoolId === DEMO_SCHOOL_ID) return { provisioned: false as const, reason: "demo-school" };

  const prepared = await withSchoolPrincipalContextTransaction(
    teacherPrincipal(input.schoolId, input.teacherId),
    async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: input.subjectId, schoolId: input.schoolId, teacherId: input.teacherId },
        select: {
          id: true,
          code: true,
          title: true,
          googleChatSpace: { select: { spaceName: true, displayName: true, spaceUri: true } }
        }
      });
      if (!subject) return { kind: "class-not-found" as const };
      if (subject.googleChatSpace) return { kind: "existing" as const, space: subject.googleChatSpace };
      const connection = await tx.googleChatConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: input.schoolId, teacherId: input.teacherId } }
      });
      if (!connection) return { kind: "teacher-not-connected" as const };
      return { kind: "ready" as const, subject, connection };
    }
  ).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "teacher-unavailable" as const };
    throw cause;
  });

  if (prepared.kind === "class-not-found") return { provisioned: false as const, reason: "class-not-found" };
  if (prepared.kind === "teacher-unavailable") return { provisioned: false as const, reason: "teacher-unavailable" };
  if (prepared.kind === "teacher-not-connected") return { provisioned: false as const, reason: "teacher-not-connected" };
  if (prepared.kind === "existing") return { provisioned: true as const, existing: true, space: prepared.space };
  if (!hasApprovedGoogleChatScopes(prepared.connection.scopes) ||
      !hasGoogleChatScopes(prepared.connection.scopes, GOOGLE_CHAT_ADMIN_SCOPES)) {
    return { provisioned: false as const, reason: "reconnect-required" };
  }

  try {
    const token = await googleChatAccessToken(prepared.connection);
    const displayName = (prepared.subject.code + " — " + prepared.subject.title).slice(0, 100);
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

    const saved = await withSchoolPrincipalContextTransaction(
      teacherPrincipal(input.schoolId, input.teacherId),
      async tx => {
        const subject = await tx.subject.findFirst({
          where: {
            id: input.subjectId,
            schoolId: input.schoolId,
            teacherId: input.teacherId
          },
          select: { id: true, googleChatSpace: { select: { spaceName: true } } }
        });
        if (!subject) return { kind: "class-not-found" as const };
        if (subject.googleChatSpace) return { kind: "already-linked" as const };
        const space = await tx.googleChatSpace.create({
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
        return { kind: "saved" as const, space };
      }
    );
    if (saved.kind !== "saved") {
      return {
        provisioned: false as const,
        reason: saved.kind === "class-not-found" ? "class-not-found" : "already-linked"
      };
    }

    let rosterSync: RosterSyncSummary | null = null;
    try {
      rosterSync = await syncGoogleChatSubjectRoster(input.subjectId, input.schoolId, input.teacherId);
    } catch (error) {
      console.warn("Google Chat Space was created but automatic roster invitations need a manual retry:", error);
    }
    return { provisioned: true as const, existing: false, space: saved.space, rosterSync };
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
  if (input.schoolId === DEMO_SCHOOL_ID) return { processed: 0, synced: 0, failed: 0, remaining: 0 };

  const enrollments = await withSchoolPrincipalContextTransaction(
    { id: input.studentId, schoolId: input.schoolId, role: "STUDENT" as const },
    tx => tx.enrollment.findMany({
      where: {
        studentUserId: input.studentId,
        student: {
          is: {
            id: input.studentId,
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
      select: { id: true, subject: { select: { teacherId: true } } },
      orderBy: { createdAt: "asc" },
      take: 30
    })
  );

  let synced = 0;
  let failed = 0;
  for (let offset = 0; offset < enrollments.length; offset += 5) {
    const results = await Promise.all(
      enrollments.slice(offset, offset + 5).map(item =>
        syncGoogleChatEnrollment(item.id, input.schoolId, item.subject.teacherId)
      )
    );
    for (const result of results) {
      if (result.synced) synced += 1;
      else if (
        result.reason !== "missing-google-identity" &&
        result.reason !== "not-configured" &&
        result.reason !== "teacher-not-connected" &&
        result.reason !== "space-deleted"
      ) failed += 1;
    }
  }
  return {
    processed: enrollments.length,
    synced,
    failed,
    remaining: Math.max(0, enrollments.length - synced - failed)
  };
}
