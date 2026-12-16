import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activityEnrollmentIdentity, activityHeaders } from "@/lib/class-activities";
import { countUnreadLessons } from "@/lib/activity-badges";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status,
  headers: { ...activityHeaders, "Cache-Control": "private, no-store" }
});
const error = (message: string, status = 400) => reply({ error: message }, status);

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
  const params = new URL(request.url).searchParams;
  const academicYear = params.get("academicYear")?.trim() || "";
  const term = params.get("term")?.trim() || "";

  if (academicYear && !/^\d{4}-\d{4}$/.test(academicYear)) {
    return error("Choose a valid academic year.");
  }
  if (term.length > 80) return error("Choose a valid academic term.");

  const student = await requireRole("STUDENT");
  if (student) {
    if (student.isDemo) {
      return reply({ role: "STUDENT", unreadLessons: 0, pendingAssignments: 0, total: 0 });
    }

    const enrollments = await prisma.enrollment.findMany({
      where: {
        OR: activityEnrollmentIdentity(student),
        subject: { schoolId: student.schoolId, ...periodFilter(academicYear, term) }
      },
      orderBy: { id: "asc" },
      take: 1000,
      select: { id: true, subjectId: true }
    });
    const enrollmentIds = [...new Set(enrollments.map(row => row.id))];
    const subjectIds = [...new Set(enrollments.map(row => row.subjectId))];
    if (!subjectIds.length) {
      return reply({ role: "STUDENT", unreadLessons: 0, pendingAssignments: 0, total: 0 });
    }

    const now = new Date();
    const [lessons, pendingAssignments] = await Promise.all([
      prisma.lmsLesson.findMany({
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
      prisma.classActivity.count({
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
          // satisfies the student's submission requirement.
          submissions: { none: { enrollmentId: { in: enrollmentIds } } }
        }
      })
    ]);

    const unreadLessons = countUnreadLessons(lessons);
    return reply({
      role: "STUDENT",
      unreadLessons,
      pendingAssignments,
      total: unreadLessons + pendingAssignments
    });
  }

  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) {
    return reply({ role: "TEACHER", pendingReviews: 0, total: 0 });
  }

  // Keep this badge aligned with the official grade-finalization guard:
  // assignment submissions, legacy Class Activities quiz attempts, and LMS
  // quiz attempts that still require written-answer review.
  const subjectScope = {
    schoolId: teacher.schoolId,
    teacherId: teacher.id,
    ...periodFilter(academicYear, term)
  };
  const [pendingAssignments, pendingLegacyQuizAttempts, pendingLmsQuizAttempts] = await Promise.all([
    prisma.activitySubmission.count({
      where: {
        offline: false,
        gradedAt: null,
        activity: {
          kind: "ASSIGNMENT",
          practice: false,
          // Closed assignments may still contain work that needs grading.
          status: { in: ["OPEN", "CLOSED"] },
          subject: subjectScope
        }
      }
    }),
    prisma.quizAttempt.count({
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
    prisma.lmsQuizAttempt.count({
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
  ]);
  const pendingReviews = pendingAssignments + pendingLegacyQuizAttempts + pendingLmsQuizAttempts;

  return reply({
    role: "TEACHER",
    pendingReviews,
    total: pendingReviews
  });
}
