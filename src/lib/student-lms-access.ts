import type { Prisma } from "@/generated/prisma/client";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";
import { activityEnrollmentIdentity } from "@/lib/class-activities";

export type StudentLmsPrincipal = {
  id: string;
  schoolId: string;
  studentNumber: string | null;
  isDemo?: boolean;
};

export type StudentLmsLessonAccess = {
  lesson: {
    id: string;
    isLocked: boolean;
    isPreview: boolean;
    prerequisiteId: string | null;
    completionTrigger: string;
    activity: { module: { subject: { id: string } } };
  };
  prerequisiteCompleted: boolean;
};

/**
 * Revalidates the student and keeps every lesson/notes/progress query on the
 * same school-scoped transaction client.
 */
export async function withStudentLmsContextTransaction<TResult>(
  student: StudentLmsPrincipal,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult | null> {
  if (student.isDemo) return null;
  try {
    return await withSchoolPrincipalContextTransaction({
      id: student.id,
      schoolId: student.schoolId,
      role: "STUDENT",
      isDemo: student.isDemo
    }, operation);
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return null;
    throw error;
  }
}

/**
 * Must be called on the transaction supplied by withStudentLmsContextTransaction.
 * The exact lesson is nested under a published class in the student's school,
 * with an enrollment matching the current student identity.
 */
export async function findStudentLmsLessonAccessInTransaction(
  transaction: Prisma.TransactionClient,
  student: StudentLmsPrincipal,
  lessonId: string,
  options: { requireAvailable?: boolean } = {}
): Promise<StudentLmsLessonAccess | null> {
  const lesson = await transaction.lmsLesson.findFirst({
    where: {
      id: lessonId,
      activity: {
        type: "LESSON",
        isPublished: true,
        ...(options.requireAvailable ? {
          OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }]
        } : {}),
        module: {
          isPublished: true,
          subject: {
            schoolId: student.schoolId,
            enrollments: { some: { OR: activityEnrollmentIdentity(student) } }
          }
        }
      }
    },
    select: {
      id: true,
      isLocked: true,
      isPreview: true,
      prerequisiteId: true,
      completionTrigger: true,
      activity: {
        select: {
          module: {
            select: {
              subject: { select: { id: true } }
            }
          }
        }
      }
    }
  });
  if (!lesson) return null;

  let prerequisiteCompleted = !(lesson.isLocked && !lesson.isPreview);
  if (!prerequisiteCompleted && lesson.prerequisiteId) {
    const prerequisite = await transaction.lmsLessonProgress.findUnique({
      where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.prerequisiteId } },
      select: { isCompleted: true }
    });
    prerequisiteCompleted = Boolean(prerequisite?.isCompleted);
  }

  return { lesson, prerequisiteCompleted };
}
