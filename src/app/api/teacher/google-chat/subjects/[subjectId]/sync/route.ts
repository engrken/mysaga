import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { Prisma } from "@/generated/prisma/client";
import { getLiveGoogleChatSpace, googleChatAccessToken, syncGoogleChatEnrollment } from "@/lib/google-chat";
import { GOOGLE_CHAT_SCOPE, hasGoogleChatScopes, hasApprovedGoogleChatScopes } from "@/lib/google-chat-scopes";

export const runtime = "nodejs";
type Context = { params: Promise<{ subjectId: string }> };

export async function POST(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const };
  const preflight = await withSchoolPrincipalContextTransaction(principal, async tx => {
    const subject = await tx.subject.findFirst({
      where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id, googleChatSpace: { isNot: null } },
      select: { id: true, googleChatSpace: { select: { spaceName: true } } }
    });
    if (!subject?.googleChatSpace) return { kind: "not-found" as const };
    const connection = await tx.googleChatConnection.findUnique({
      where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
    });
    return {
      kind: "ready" as const,
      subjectId: subject.id,
      spaceName: subject.googleChatSpace.spaceName,
      connection
    };
  }).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (preflight.kind === "unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (preflight.kind === "not-found") return NextResponse.json({ error: "Class or linked Google Chat Space not found." }, { status: 404 });
  const { subjectId: verifiedSubjectId, spaceName, connection } = preflight;
  if (!connection) return NextResponse.json({ error: "Reconnect your Google account before syncing Chat members." }, { status: 409 });
  if (!hasApprovedGoogleChatScopes(connection.scopes) || !hasGoogleChatScopes(connection.scopes, [GOOGLE_CHAT_SCOPE.spacesReadonly, GOOGLE_CHAT_SCOPE.memberships])) {
    return NextResponse.json({ error: "Reconnect Google Chat and approve the Space-viewing and membership permissions before syncing class members.", reconnectRequired: true }, { status: 409 });
  }

  try {
    const accessToken = await googleChatAccessToken(connection);
    const live = await getLiveGoogleChatSpace({
      accessToken,
      schoolId: teacher.schoolId,
      subjectId: verifiedSubjectId,
      teacherId: teacher.id,
      spaceName
    });
    if (live.deleted) {
      return NextResponse.json({
        spaceDeleted: true, processed: 0, synced: 0, failed: 0, remaining: 0
      }, { headers: { "Cache-Control": "no-store" } });
    }
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not verify the linked Google Chat Space."
    }, { status: 502 });
  }

  const pendingWhere: Prisma.EnrollmentWhereInput = {
    subjectId,
    subject: { schoolId: teacher.schoolId, teacherId: teacher.id },
    studentUserId: { not: null },
    student: { is: { schoolId: teacher.schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null, googleIdentity: { is: { schoolId: teacher.schoolId } } } },
    OR: [
      { googleChatMembership: { is: null } },
      { googleChatMembership: { is: { status: { in: ["PENDING", "FAILED"] } } } }
    ]
  };
  const pending = await withSchoolPrincipalContextTransaction(principal, tx => tx.enrollment.findMany({
    where: pendingWhere, select: { id: true }, orderBy: { createdAt: "asc" }, take: 25
  }));
  let synced = 0;
  let failed = 0;
  for (let i = 0; i < pending.length; i += 5) {
    const batch = await Promise.all(pending.slice(i, i + 5).map(enrollment => syncGoogleChatEnrollment(enrollment.id, teacher.schoolId, teacher.id)));
    let spaceDeleted = false;
    for (const result of batch) {
      if (result.synced) synced += 1;
      else if (result.reason === "space-deleted") spaceDeleted = true;
      else if (result.reason !== "not-configured" && result.reason !== "teacher-not-connected") failed += 1;
    }
    if (spaceDeleted) {
      await withSchoolPrincipalContextTransaction(principal, tx => tx.googleChatMembershipSync.updateMany({
        where: { schoolId: teacher.schoolId, subjectId, subject: { schoolId: teacher.schoolId, teacherId: teacher.id } },
        data: { googleMembershipName: null, status: "PENDING", lastError: null }
      }));
      return NextResponse.json({
        spaceDeleted: true, processed: pending.length, synced: 0, failed: 0, remaining: 0
      }, { headers: { "Cache-Control": "no-store" } });
    }
  }

  const counts = await withSchoolPrincipalContextTransaction(principal, async tx => Promise.all([
    tx.enrollment.count({ where: pendingWhere }),
    tx.enrollment.count({ where: { subjectId, subject: { schoolId: teacher.schoolId, teacherId: teacher.id } } }),
    tx.enrollment.count({
      where: {
        subjectId, subject: { schoolId: teacher.schoolId, teacherId: teacher.id }, studentUserId: { not: null },
        student: { is: { schoolId: teacher.schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null } }
      }
    }),
    tx.enrollment.count({
      where: {
        subjectId, subject: { schoolId: teacher.schoolId, teacherId: teacher.id }, studentUserId: { not: null },
        student: { is: { schoolId: teacher.schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null, googleIdentity: { is: { schoolId: teacher.schoolId } } } }
      }
    })
  ]));
  const [remaining, totalRoster, verifiedRoster, linkedGoogleRoster] = counts;
  return NextResponse.json({
    processed: pending.length,
    synced,
    failed,
    remaining,
    totalRoster,
    missingVerifiedAccounts: Math.max(0, totalRoster - verifiedRoster),
    missingGoogleAccounts: Math.max(0, verifiedRoster - linkedGoogleRoster)
  }, { headers: { "Cache-Control": "no-store" } });
}
