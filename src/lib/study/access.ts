import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import type { LmsStudentIdentity } from "@/lib/lms-quiz-access";
import { studyFeatureEnabled } from "@/lib/study/flags";

type StudentSession = NonNullable<Awaited<ReturnType<typeof requireRole>>>;

export type StudyGateResult =
  | { ok: true; student: StudentSession }
  | { ok: false; status: 403 | 404; error: "forbidden" | "not_found" };

/**
 * Single entry guard for every /api/study route and study page.
 * 404 hides the feature when it is off globally or for the student's school.
 * 403 covers teachers, logged-out users and demo sessions.
 */
export async function requireStudyStudent(): Promise<StudyGateResult> {
  if (!studyFeatureEnabled()) return { ok: false, status: 404, error: "not_found" };
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo) return { ok: false, status: 403, error: "forbidden" };
  const school = await prisma.school.findUnique({
    where: { id: student.schoolId },
    select: { studyAiEnabled: true }
  });
  if (!school?.studyAiEnabled) return { ok: false, status: 404, error: "not_found" };
  return { ok: true, student };
}

/**
 * Loads a lesson the student may study from: published, same school, enrolled in the class,
 * not manually locked. Modeled on findPublishedStudentQuiz in lms-quiz-access.ts.
 * NOTE: prerequisite-based locking (LmsLesson.prerequisiteId) is not evaluated yet.
 */
export async function findPublishedStudentLesson(lessonId: string, student: LmsStudentIdentity) {
  const lesson = await prisma.lmsLesson.findUnique({
    where: { id: lessonId },
    select: {
      id: true,
      content: true,
      isLocked: true,
      activity: {
        select: {
          id: true,
          type: true,
          title: true,
          isPublished: true,
          availableAt: true,
          module: {
            select: {
              id: true,
              title: true,
              isPublished: true,
              subject: { select: { id: true, schoolId: true, code: true, title: true } }
            }
          }
        }
      }
    }
  });
  if (!lesson) return null;

  const activity = lesson.activity;
  const lmsModule = activity.module;
  const subject = lmsModule.subject;
  const now = new Date();
  if (
    lesson.isLocked ||
    activity.type !== "LESSON" ||
    !activity.isPublished ||
    !lmsModule.isPublished ||
    subject.schoolId !== student.schoolId ||
    (activity.availableAt && activity.availableAt > now)
  ) return null;

  const enrollment = await prisma.enrollment.findFirst({
    where: { subjectId: subject.id, OR: activityEnrollmentIdentity(student) },
    select: { id: true }
  });
  if (!enrollment) return null;

  return { lesson, activity, module: lmsModule, subject };
}

/** Lessons the student can pick on the Pick source screen (capped at 200). */
export async function listStudentStudyLessons(student: LmsStudentIdentity) {
  const now = new Date();
  const rows = await prisma.lmsLesson.findMany({
    where: {
      isLocked: false,
      activity: {
        type: "LESSON",
        isPublished: true,
        OR: [{ availableAt: null }, { availableAt: { lte: now } }],
        module: {
          isPublished: true,
          subject: {
            schoolId: student.schoolId,
            enrollments: { some: { OR: activityEnrollmentIdentity(student) } }
          }
        }
      }
    },
    take: 200,
    select: {
      id: true,
      activity: {
        select: {
          title: true,
          module: {
            select: {
              title: true,
              subject: { select: { id: true, code: true, title: true } }
            }
          }
        }
      }
    }
  });

  return rows
    .map(row => ({
      id: row.id,
      title: row.activity.title,
      moduleTitle: row.activity.module.title,
      subjectId: row.activity.module.subject.id,
      subjectCode: row.activity.module.subject.code,
      subjectTitle: row.activity.module.subject.title
    }))
    .sort((a, b) =>
      a.subjectTitle.localeCompare(b.subjectTitle) ||
      a.moduleTitle.localeCompare(b.moduleTitle) ||
      a.title.localeCompare(b.title)
    );
}
