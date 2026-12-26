import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityEnrollmentIdentity, activityHeaders } from "@/lib/class-activities";
import { countUnreadLessons } from "@/lib/activity-badges";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status,
  headers: { ...activityHeaders, "Cache-Control": "private, no-store" }
});

function periodFilter(academicYear: string, term: string) {
  return {
    ...(academicYear ? { academicYear } : {}),
    ...(term ? {
      term: term === "3rd Semester" || term === "3rd Trimester"
        ? { in: ["3rd Semester", "3rd Trimester"] }
        : term
    } : {})
  };
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const requestId = randomUUID();
  let role: "STUDENT" | "TEACHER" | "UNKNOWN" = "UNKNOWN";
  let outcome: "success" | "rejected" | "exception" = "success";
  let statusCode = 200;
  let sessionMs: number | null = null;
  let enrollmentQueryMs: number | null = null;
  let badgeQueryMs: number | null = null;

  const respond = (body: unknown, status = 200) => {
    statusCode = status;
    if (status >= 400) outcome = "rejected";
    return reply(body, status);
  };
  const elapsedMs = (since: number) =>
    Math.round((performance.now() - since) * 10) / 10;

  try {
    const params = new URL(request.url).searchParams;
    const academicYear = params.get("academicYear")?.trim() || "";
    const term = params.get("term")?.trim() || "";

    if (academicYear && !/^\d{4}-\d{4}$/.test(academicYear)) {
      return respond({ error: "Choose a valid academic year." }, 400);
    }
    if (term.length > 80) return respond({ error: "Choose a valid academic term." }, 400);

    const authStartedAt = performance.now();
    const actor = await getSession();
    sessionMs = elapsedMs(authStartedAt);
    if (!actor || (actor.role !== "STUDENT" && actor.role !== "TEACHER")) {
      return respond({ error: "Unauthorized." }, 401);
    }

    role = actor.role;
    if (actor.role === "STUDENT") {
      const student = actor;
      if (student.isDemo) {
        return respond({ role: "STUDENT", unreadLessons: 0, pendingAssignments: 0, total: 0 });
      }

      const enrollmentStartedAt = performance.now();
      const studentData = await withSchoolPrincipalContextTransaction({
        id: student.id,
        schoolId: student.schoolId,
        role: "STUDENT"
      }, async tx => {
        const enrollments = await tx.enrollment.findMany({
          where: {
            OR: activityEnrollmentIdentity(student),
            subject: { schoolId: student.schoolId, ...periodFilter(academicYear, term) }
          },
          orderBy: { id: "asc" },
          take: 1000,
          select: { id: true, subjectId: true }
        });
        const enrollmentDurationMs = elapsedMs(enrollmentStartedAt);
        const enrollmentIds = [...new Set(enrollments.map(row => row.id))];
        const subjectIds = [...new Set(enrollments.map(row => row.subjectId))];
        if (!subjectIds.length) {
          return { lessons: [], pendingAssignments: 0, enrollmentDurationMs, badgeDurationMs: 0 };
        }

        const now = new Date();
        const badgeStartedAt = performance.now();
        const [lessons, pendingAssignments] = await Promise.all([
          tx.lmsLesson.findMany({
            where: {
              activity: {
                type: "LESSON",
                isPublished: true,
                OR: [{ availableAt: null }, { availableAt: { lte: now } }],
                module: { isPublished: true, classId: { in: subjectIds } }
              }
            },
            select: {
              id: true,
              isLocked: true,
              isPreview: true,
              prerequisiteId: true,
              progress: {
                where: { studentId: student.id },
                take: 1,
                select: { isCompleted: true }
              },
              prerequisite: {
                select: {
                  progress: {
                    where: { studentId: student.id },
                    take: 1,
                    select: { isCompleted: true }
                  }
                }
              }
            }
          }),
          tx.classActivity.count({
            where: {
              subjectId: { in: subjectIds },
              kind: "ASSIGNMENT",
              status: "OPEN",
              practice: false,
              AND: [
                { OR: [{ publishAt: null }, { publishAt: { lte: now } }] },
                { OR: [{ availableAt: null }, { availableAt: { lte: now } }] }
              ],
              // Any saved submission, including work recorded offline by the teacher,
              // satisfies the student submission requirement.
              submissions: { none: { enrollmentId: { in: enrollmentIds } } }
            }
          })
        ]);
        return {
          lessons,
          pendingAssignments,
          enrollmentDurationMs,
          badgeDurationMs: elapsedMs(badgeStartedAt)
        };
      });
      enrollmentQueryMs = studentData.enrollmentDurationMs;
      badgeQueryMs = studentData.badgeDurationMs;
      const unreadLessons = countUnreadLessons(studentData.lessons);
      return respond({
        role: "STUDENT",
        unreadLessons,
        pendingAssignments: studentData.pendingAssignments,
        total: unreadLessons + studentData.pendingAssignments
      });
    }
    const teacher = actor;
    if (teacher.isDemo) {
      return respond({ role: "TEACHER", pendingReviews: 0, total: 0 });
    }

    const badgeStartedAt = performance.now();
    const subjectScope = {
      schoolId: teacher.schoolId,
      teacherId: teacher.id,
      ...periodFilter(academicYear, term)
    };
    const [pendingAssignments, pendingLegacyQuizAttempts, pendingLmsQuizAttempts] =
      await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER"
      }, async tx => Promise.all([
        tx.activitySubmission.count({
          where: {
            offline: false,
            gradedAt: null,
            activity: {
              kind: "ASSIGNMENT",
              practice: false,
              // Prior student work can still need review after a teacher closes or unpublishes the activity.
              subject: subjectScope
            }
          }
        }),
        tx.quizAttempt.count({
          where: {
            submittedAt: { not: null },
            gradedAt: null,
            activity: {
              kind: "QUIZ",
              practice: false,
              subject: subjectScope
            }
          }
        }),
        tx.lmsQuizAttempt.count({
          where: {
            status: "NEEDS_MANUAL_GRADING",
            quiz: {
              activity: {
                practice: false,
                module: { subject: subjectScope }
              }
            }
          }
        })
      ]));
    badgeQueryMs = elapsedMs(badgeStartedAt);
    const pendingReviews = pendingAssignments + pendingLegacyQuizAttempts + pendingLmsQuizAttempts;

    return respond({
      role: "TEACHER",
      pendingReviews,
      total: pendingReviews
    });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return respond({ error: "Unauthorized." }, 401);
    }
    outcome = "exception";
    statusCode = 500;
    throw error;
  } finally {
    // Never log identities, tenant/class IDs, academic periods, badge counts,
    // request parameters, raw errors, submissions, grades, or OAuth material.
    console.info("[saga:performance] activity-badges", JSON.stringify({
      event: "saga.activity_badges",
      requestId,
      role,
      outcome,
      statusCode,
      durationMs: elapsedMs(startedAt),
      ...(sessionMs === null ? {} : { sessionMs }),
      ...(enrollmentQueryMs === null ? {} : { enrollmentQueryMs }),
      ...(badgeQueryMs === null ? {} : { badgeQueryMs })
    }));
  }
}
