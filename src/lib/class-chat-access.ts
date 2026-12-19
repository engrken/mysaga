import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isCommunicationsUatEnabledForUser } from "@/lib/communications-uat";

/**
 * Resolve a class-chat subject only when the current, non-demo account may
 * participate in that class. Teachers may access only their own subjects;
 * students must have a matching same-school enrollment.
 */
export async function findClassChatAccess(subjectId: string) {
  const user = await getSession();
  if (!user || !isCommunicationsUatEnabledForUser(user)) return null;

  const subject = user.role === "TEACHER"
    ? await prisma.subject.findFirst({
        where: { id: subjectId, schoolId: user.schoolId, teacherId: user.id },
        select: { id: true, schoolId: true, teacherId: true }
      })
    : await prisma.subject.findFirst({
        where: {
          id: subjectId,
          schoolId: user.schoolId,
          enrollments: {
            some: {
              OR: [
                { studentUserId: user.id },
                ...(user.studentNumber?.trim() ? [{
                  studentUserId: null,
                  studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const }
                }] : [])
              ]
            }
          }
        },
        select: { id: true, schoolId: true, teacherId: true }
      });

  return subject ? { user, subject } : null;
}
