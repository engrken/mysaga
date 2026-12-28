import { NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  SchoolPrincipalContextError,
  TenantManagerContextError,
  withSchoolPrincipalContextTransaction,
  withTenantManagerContextTransaction
} from "@/lib/tenant-context";
import { summarizeGoogleDriveStudentAccessReadiness } from "@/lib/google-drive-student-access-readiness.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const SCHOOL_ID = "school_fcu";

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        Pragma: "no-cache",
        "X-Content-Type-Options": "nosniff"
      }
    }
  );
}

async function lockFcuReadinessSchool(transaction: Prisma.TransactionClient): Promise<void> {
  const schools = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "School"
    WHERE "id" = ${SCHOOL_ID}
    FOR SHARE
  `;
  if (schools.length !== 1) throw new Error("SCHOOL_NOT_FOUND");
}

async function readFcuStudentAccessReadiness(transaction: Prisma.TransactionClient) {
  const attachments = await transaction.classActivityAttachment.findMany({
    where: {
      driveFileId: { not: null },
      activity: { subject: { schoolId: SCHOOL_ID } }
    },
    select: {
      driveFileId: true,
      activity: {
        select: {
          subjectId: true,
          subject: { select: { code: true, title: true } }
        }
      }
    },
    orderBy: { createdAt: "asc" }
  });

  const subjectIds = [...new Set(
    attachments
      .map(row => row.activity.subjectId)
      .filter((value): value is string => Boolean(value))
  )];

  const enrollments = subjectIds.length
    ? await transaction.enrollment.findMany({
        where: {
          subjectId: { in: subjectIds },
          OR: [
            { studentUserId: null },
            {
              student: {
                is: {
                  schoolId: SCHOOL_ID,
                  role: "STUDENT",
                  disabledAt: null
                }
              }
            }
          ]
        },
        select: {
          id: true,
          subjectId: true,
          studentUserId: true,
          student: {
            select: {
              schoolId: true,
              googleIdentity: {
                select: {
                  schoolId: true,
                  googleSubject: true,
                  googleEmail: true,
                  emailVerifiedAt: true
                }
              }
            }
          },
          subject: { select: { code: true, title: true } }
        }
      })
    : [];

  return {
    attachments: attachments.map(row => ({
      fileId: row.driveFileId,
      subjectId: row.activity.subjectId,
      subject: row.activity.subject
    })),
    enrollments: enrollments.map(row => ({
      enrollmentId: row.id,
      subjectId: row.subjectId,
      studentUserId: row.studentUserId,
      student: row.student
    }))
  };
}

async function loadFcuStudentAccessReadiness(
  user: NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>
) {
  if (user.isTenantManager) {
    return withTenantManagerContextTransaction(
      { id: user.id, email: user.email, schoolId: user.schoolId },
      configuredTenantManagerEmail(),
      async transaction => {
        await lockFcuReadinessSchool(transaction);
        return readFcuStudentAccessReadiness(transaction);
      }
    );
  }

  return withSchoolPrincipalContextTransaction(
    { id: user.id, schoolId: SCHOOL_ID, role: "TEACHER", isDemo: user.isDemo },
    async transaction => {
      const actor = await transaction.user.findFirst({
        where: {
          id: user.id,
          schoolId: SCHOOL_ID,
          email: user.email,
          role: "TEACHER",
          isSchoolAdmin: true,
          disabledAt: null,
          emailVerifiedAt: { not: null }
        },
        select: { id: true }
      });
      if (!actor) throw new Error("SCHOOL_ADMIN_ACCESS_REVOKED");
      return readFcuStudentAccessReadiness(transaction);
    }
  );
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return jsonError("This request must come from the SAGA Portal origin.", 403);
  }

  const user = await requireSchoolAdmin(SCHOOL_ID);
  if (!user) return jsonError("FCU school administrator access is required.", 403);

  const throttle = await checkAuthThrottle(
    request,
    "google-drive-student-access-readiness:" + user.id,
    3,
    15 * 60 * 1000,
    "identity"
  );
  if (!throttle.allowed) {
    return jsonError("The readiness check limit has been reached. Try again in 15 minutes.", 429);
  }

  try {
    const readinessData = await loadFcuStudentAccessReadiness(user);
    const readiness = summarizeGoogleDriveStudentAccessReadiness(
      readinessData.attachments,
      readinessData.enrollments,
      SCHOOL_ID
    );

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      inventoryTransaction: "VALIDATED TENANT TRANSACTION — READ-ONLY DATA QUERIES",
      source: "FCU class-activity Drive attachment references and active enrollments",
      driveApiRequests: 0,
      noPermissionChanges: true,
      readiness
    }, {
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        Pragma: "no-cache",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    if (error instanceof TenantManagerContextError ||
        error instanceof SchoolPrincipalContextError ||
        (error instanceof Error && error.message === "SCHOOL_ADMIN_ACCESS_REVOKED")) {
      return jsonError("FCU school administrator access is no longer valid. Refresh the page and sign in again.", 403);
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
      return jsonError("FCU school workspace not found.", 404);
    }
    console.error("FCU Google Drive student readiness check failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    return jsonError("The student identity readiness check could not be completed. No Drive permissions were changed.", 500);
  }
}
