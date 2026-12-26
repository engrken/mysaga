import {
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";
import { activityEnrollmentIdentity } from "@/lib/class-activities";

export type LmsStudentIdentity = {
  id: string;
  schoolId: string;
  studentNumber: string | null;
  sessionVersion: number;
};

export async function findPublishedStudentQuiz(
  quizId: string,
  student: LmsStudentIdentity,
  options: { allowPastDue?: boolean } = {}
) {
  return withSchoolPrincipalContextTransaction({
    id: student.id,
    schoolId: student.schoolId,
    role: "STUDENT",
    sessionVersion: student.sessionVersion
  }, async tx => {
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

    return { quiz, activity, module: lmsModule, subject, enrollment };
  });
}
