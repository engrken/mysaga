import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import { withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { getLiveGoogleChatSpace, googleChatAccessToken, syncGoogleChatEnrollment } from "@/lib/google-chat";
import { GOOGLE_CHAT_SCOPE, hasGoogleChatScopes, hasApprovedGoogleChatScopes } from "@/lib/google-chat-scopes";

export const runtime = "nodejs";
type Context = { params: Promise<{ subjectId: string }> };

export async function POST(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const withTeacherContext = <T>(operation: (transaction: Prisma.TransactionClient) => Promise<T>) =>
    withSchoolPrincipalContextTransaction(
      { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", sessionVersion: teacher.sessionVersion },
      operation
    );
  const { subjectId } = await context.params;
  const subject = await withTeacherContext(transaction => transaction.subject.findFirst({
    where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id, googleChatSpace: { isNot: null } },
    select: { id: true, googleChatSpace: { select: { spaceName: true } } }
  }));
  if (!subject?.googleChatSpace) return NextResponse.json({ error: "Class or linked Google Chat Space not found." }, { status: 404 });

  const connection = await withTeacherContext(transaction =>
    transaction.googleChatConnection.findUnique({
      where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
    })
  );
  if (!connection) return NextResponse.json({ error: "Reconnect your Google account before syncing Chat members." }, { status: 409 });
  if (!hasApprovedGoogleChatScopes(connection.scopes) || !hasGoogleChatScopes(connection.scopes, [GOOGLE_CHAT_SCOPE.spacesReadonly, GOOGLE_CHAT_SCOPE.memberships])) {
    return NextResponse.json({ error: "Reconnect Google Chat and approve the Space-viewing and membership permissions before syncing class members.", reconnectRequired: true }, { status: 409 });
  }

  try {
    const accessToken = await googleChatAccessToken(connection);
    const live = await getLiveGoogleChatSpace({
      accessToken,
      schoolId: teacher.schoolId,
      subjectId,
      teacherId: teacher.id,
      spaceName: subject.googleChatSpace.spaceName
    });
    if (live.deleted) {
      return NextResponse.json({
        spaceDeleted: true,
        processed: 0,
        synced: 0,
        failed: 0,
        remaining: 0
      }, { headers: { "Cache-Control": "no-store" } });
    }
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not verify the linked Google Chat Space."
    }, { status: 502 });
  }

  const pendingWhere: Prisma.EnrollmentWhereInput = {
    subjectId,
    studentUserId: { not: null },
    student: { is: { schoolId: teacher.schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null, googleIdentity: { is: { schoolId: teacher.schoolId } } } },
    OR: [
      { googleChatMembership: { is: null } },
      { googleChatMembership: { is: { status: { in: ["PENDING", "FAILED"] } } } }
    ]
  };
  const enrollments = await withTeacherContext(transaction =>
    transaction.enrollment.findMany({
      where: pendingWhere, select: { id: true }, orderBy: { createdAt: "asc" }, take: 25
    })
  );
  let synced = 0;
  let failed = 0;
  for (let i = 0; i < enrollments.length; i += 5) {
    const batch = await Promise.all(enrollments.slice(i, i + 5).map(enrollment => syncGoogleChatEnrollment(enrollment.id, teacher.schoolId)));
    let spaceDeleted = false;
    for (const result of batch) {
      if (result.synced) synced++;
      else if (result.reason === "space-deleted") spaceDeleted = true;
      else if (result.reason !== "not-configured" && result.reason !== "teacher-not-connected") failed++;
    }
    if (spaceDeleted) {
      // A concurrent member request may have completed just after another
      // request confirmed deletion. Reset every record after the batch settles.
      await withTeacherContext(transaction =>
        transaction.googleChatMembershipSync.updateMany({
          where: { schoolId: teacher.schoolId, subjectId },
          data: { googleMembershipName: null, status: "PENDING", lastError: null }
        })
      );
      return NextResponse.json({
        spaceDeleted: true,
        processed: enrollments.length,
        synced: 0,
        failed: 0,
        remaining: 0
      }, { headers: { "Cache-Control": "no-store" } });
    }
  }
  const [remaining, totalRoster, verifiedRoster, linkedGoogleRoster] = await withTeacherContext(transaction => Promise.all([
    transaction.enrollment.count({ where: pendingWhere }),
    transaction.enrollment.count({ where: { subjectId, subject: { schoolId: teacher.schoolId } } }),
    transaction.enrollment.count({
      where: {
        subjectId,
        subject: { schoolId: teacher.schoolId },
        studentUserId: { not: null },
        student: { is: { schoolId: teacher.schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null } }
      }
    }),
    transaction.enrollment.count({
      where: {
        subjectId,
        subject: { schoolId: teacher.schoolId },
        studentUserId: { not: null },
        student: {
          is: {
            schoolId: teacher.schoolId,
            role: "STUDENT",
            emailVerifiedAt: { not: null },
            disabledAt: null,
            googleIdentity: { is: { schoolId: teacher.schoolId } }
          }
        }
      }
    })
  ]));
  return NextResponse.json({
    processed: enrollments.length,
    synced,
    failed,
    remaining,
    totalRoster,
    missingVerifiedAccounts: Math.max(0, totalRoster - verifiedRoster),
    missingGoogleAccounts: Math.max(0, verifiedRoster - linkedGoogleRoster)
  }, { headers: { "Cache-Control": "no-store" } });
}
