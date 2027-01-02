import type { Prisma } from "@/generated/prisma/client";
import { getSession } from "@/lib/auth";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

export type ClassChatActor = {
  id: string;
  schoolId: string;
  role: "TEACHER" | "STUDENT";
  studentNumber?: string | null;
};

export async function findClassChatSubjectInTransaction(
  tx: Prisma.TransactionClient,
  user: ClassChatActor,
  subjectId: string
) {
  if (user.role === "TEACHER") {
    return tx.subject.findFirst({
      where: { id: subjectId, schoolId: user.schoolId, teacherId: user.id },
      select: { id: true, schoolId: true, teacherId: true }
    });
  }

  return tx.subject.findFirst({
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
}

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
    }, tx => findClassChatSubjectInTransaction(tx, user, subjectId));

    return subject ? { user, subject } : null;
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return null;
    throw error;
  }
}
