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
      sessionVersion: user.sessionVersion,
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
 * Holds the current participant's principal lock while rechecking class
 * membership and executing a class-chat database operation. Use this for
 * message/read-receipt writes and message/attachment reads; a prior
 * findClassChatAccess result alone is only a point-in-time authorization.
 */
export async function withClassChatAccessTransaction<TResult>(
  subjectId: string,
  operation: (
    transaction: Prisma.TransactionClient,
    user: NonNullable<Awaited<ReturnType<typeof getSession>>>
  ) => Promise<TResult>
): Promise<TResult | null> {
  const cleanSubjectId = typeof subjectId === "string" ? subjectId.trim() : "";
  if (!cleanSubjectId || cleanSubjectId.length > 128) return null;

  const user = await getSession();
  if (!user || user.isDemo || (user.role !== "TEACHER" && user.role !== "STUDENT")) return null;

  try {
    return await withSchoolPrincipalContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role,
      sessionVersion: user.sessionVersion,
      isDemo: user.isDemo
    }, async tx => {
      const subject = user.role === "TEACHER"
        ? await tx.subject.findFirst({
            where: { id: cleanSubjectId, schoolId: user.schoolId, teacherId: user.id },
            select: { id: true }
          })
        : await tx.subject.findFirst({
            where: {
              id: cleanSubjectId,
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
            select: { id: true }
          });
      if (!subject) return null;
      return operation(tx, user);
    });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return null;
    throw error;
  }
}
