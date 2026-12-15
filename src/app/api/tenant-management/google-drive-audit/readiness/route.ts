import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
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

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return jsonError("This request must come from the SAGA Portal origin.", 403);
  }

  const user = await getSession();
  const allowedAdministrator = Boolean(
    user &&
    user.role === "TEACHER" &&
    (user.isTenantManager || (user.isSchoolAdmin && user.schoolId === SCHOOL_ID))
  );
  if (!user || !allowedAdministrator) {
    return jsonError("FCU school administrator access is required.", 403);
  }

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
    const readinessData = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");

      const attachments = await tx.classActivityAttachment.findMany({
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
          .map((row) => row.activity.subjectId)
          .filter((value): value is string => Boolean(value))
      )];

      const enrollments = subjectIds.length
        ? await tx.enrollment.findMany({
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
        attachments: attachments.map((row) => ({
          fileId: row.driveFileId,
          subjectId: row.activity.subjectId,
          subject: row.activity.subject
        })),
        enrollments: enrollments.map((row) => ({
          enrollmentId: row.id,
          subjectId: row.subjectId,
          studentUserId: row.studentUserId,
          student: row.student
        }))
      };
    }, { maxWait: 5_000, timeout: 15_000 });

    const readiness = summarizeGoogleDriveStudentAccessReadiness(
      readinessData.attachments,
      readinessData.enrollments,
      SCHOOL_ID
    );

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      inventoryTransaction: "READ ONLY",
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
    console.error("FCU Google Drive student readiness check failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    return jsonError("The student identity readiness check could not be completed. No Drive permissions were changed.", 500);
  }
}
