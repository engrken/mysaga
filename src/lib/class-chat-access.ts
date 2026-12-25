import { getSession } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

/**
 * Resolve a class-chat subject only when the current, non-demo account may
 * participate in that class. Teachers may access only their own subjects;
 * students must have a matching same-school enrollment.
 */
export async function findClassChatAccess(subjectId: string) {
  const user = await getSession();
  if (!user || user.isDemo || (user.role !== "TEACHER" && user.role !== "STUDENT")) return null;

  try {
    const subject = await withSchoolPrincipalContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role,
      isDemo: user.isDemo
    }, async tx => user.role === "TEACHER"
      ? tx.subject.findFirst({
          where: { id: subjectId, schoolId: user.schoolId, teacherId: user.id },
          select: { id: true, schoolId: true, teacherId: true }
        })
      : tx.subject.findFirst({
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
        }));

    return subject ? { user, subject } : null;
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return null;
    throw error;
  }
}


/**
 * Run class-chat database work in the same school-principal transaction that
 * revalidates current account/school state and the exact teacher ownership or
 * student enrollment for this subject. Provider I/O must remain outside this
 * callback.
 */
export async function withClassChatAccessTransaction<TResult>(
  subjectId: string,
  operation: (
    transaction: Prisma.TransactionClient,
    access: { user: NonNullable<Awaited<ReturnType<typeof getSession>>>; subject: { id: string; schoolId: string; teacherId: string } }
  ) => Promise<TResult>
): Promise<TResult | null> {
  const user = await getSession();
  if (!user || user.isDemo || (user.role !== "TEACHER" && user.role !== "STUDENT")) return null;

  try {
    return await withSchoolPrincipalContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role,
      isDemo: user.isDemo
    }, async tx => {
      const subject = user.role === "TEACHER"
        ? await tx.subject.findFirst({
            where: { id: subjectId, schoolId: user.schoolId, teacherId: user.id },
            select: { id: true, schoolId: true, teacherId: true }
          })
        : await tx.subject.findFirst({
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
      if (!subject) return null;
      return operation(tx, { user, subject });
    });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return null;
    throw error;
  }
}
