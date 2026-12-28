import {
  withSchoolPrincipalContextTransaction,
  type SchoolTransactionPrincipal
} from "@/lib/tenant-context";
import type { Prisma } from "@/generated/prisma/client";
import { activityEnrollmentIdentity } from "@/lib/class-activities";

export type LmsStudentIdentity = {
  id: string;
  schoolId: string;
  studentNumber: string | null;
  sessionVersion: number;
};

export type PublishedStudentQuizAccess = {
  quiz: Prisma.LmsQuizGetPayload<{
    include: {
      activity: {
        include: {
          module: { include: { subject: { select: { id: true; schoolId: true; gradeStatus: true; isPublished: true } } } };
          assessment: { select: { id: true; maxScore: true } };
        };
      };
      questions: { orderBy: [{ orderIndex: "asc" }, { id: "asc" }] };
    };
  }>;
  activity: Prisma.LmsActivityGetPayload<{
    include: {
      module: { include: { subject: { select: { id: true; schoolId: true; gradeStatus: true; isPublished: true } } } };
      assessment: { select: { id: true; maxScore: true } };
    };
  }>;
  module: Prisma.LmsModuleGetPayload<{
    include: { subject: { select: { id: true; schoolId: true; gradeStatus: true; isPublished: true } } };
  }>;
  subject: { id: string; schoolId: string; gradeStatus: string; isPublished: boolean };
  enrollment: { id: string; studentUserId: string | null };
};

function principalForStudent(student: LmsStudentIdentity): SchoolTransactionPrincipal {
  return {
    id: student.id,
    schoolId: student.schoolId,
    role: "STUDENT",
    sessionVersion: student.sessionVersion
  };
}

/**
 * Resolve published quiz access and perform the caller's operation while the
 * exact student generation remains row-locked in the same tenant transaction.
 * Use this for writes whose authorization must serialize with sign-out-all.
 */
export async function withPublishedStudentQuizTransaction<TResult>(
  quizId: string,
  student: LmsStudentIdentity,
  operation: (transaction: Prisma.TransactionClient, access: PublishedStudentQuizAccess) => Promise<TResult>,
  options: { allowPastDue?: boolean } = {}
): Promise<TResult | null> {
  return withSchoolPrincipalContextTransaction(principalForStudent(student), async tx => {
    const quiz = await tx.lmsQuiz.findUnique({
      where: { id: quizId },
      include: {
        activity: {
          include: {
            module: {
              include: {
                subject: { select: { id: true, schoolId: true, gradeStatus: true, isPublished: true } }
              }
            },
            assessment: { select: { id: true, maxScore: true } }
          }
        },
        questions: { orderBy: [{ orderIndex: "asc" }, { id: "asc" }] }
      }
    });
    if (!quiz) return null;

    const activity = quiz.activity;
    const lmsModule = activity.module;
    const subject = lmsModule.subject;
    const now = new Date();
    if (activity.type !== "QUIZ" || !activity.isPublished || !lmsModule.isPublished ||
        subject.schoolId !== student.schoolId ||
        (activity.availableAt && activity.availableAt > now) ||
        (!options.allowPastDue && activity.dueAt && activity.dueAt <= now)) return null;

    const enrollments = await tx.enrollment.findMany({
      where: {
        subjectId: subject.id,
        OR: activityEnrollmentIdentity(student)
      },
      orderBy: { id: "asc" },
      select: { id: true, studentUserId: true }
    });
    const enrollment = enrollments.find(row => row.studentUserId === student.id) ?? enrollments[0] ?? null;
    if (!enrollment) return null;

    return operation(tx, { quiz, activity, module: lmsModule, subject, enrollment });
  });
}

/** Read-only convenience wrapper. Mutation paths should use the transaction callback above. */
export async function findPublishedStudentQuiz(
  quizId: string,
  student: LmsStudentIdentity,
  options: { allowPastDue?: boolean } = {}
): Promise<PublishedStudentQuizAccess | null> {
  return withPublishedStudentQuizTransaction(
    quizId,
    student,
    async (_transaction, access) => access,
    options
  );
}
