import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { SCHOOL_PLAN_LIMITS } from "@/lib/plans";

export class ClassEnrollmentError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export type VerifiedStudent = {
  id: string;
  schoolId: string;
  studentNumber: string | null;
  fullName: string;
  role: string;
  emailVerifiedAt: Date | null;
};

export async function enrollVerifiedStudentInTransaction(
  tx: Prisma.TransactionClient,
  subjectId: string,
  schoolId: string,
  student: VerifiedStudent,
  actorId: string,
  requiredJoinCodeHash?: string
) {
  if (student.role !== "STUDENT" || student.schoolId !== schoolId || !student.emailVerifiedAt || !student.studentNumber) {
    throw new ClassEnrollmentError("Only verified students with a Student ID from this school can be added.", 403);
  }
  try {
    const subject = await tx.subject.findFirst({
      where: { id: subjectId, schoolId },
      select: {
        id: true,
        gradeStatus: true,
        academicYear: true,
        joinCodeHash: true,
        joinCodeExpiresAt: true,
        school: { select: { plan: true } }
      }
    });
    if (!subject) throw new ClassEnrollmentError("Class not found.", 404);

    const removed = await tx.studentSchoolRemoval.findFirst({
      where: { schoolId, studentNumber: student.studentNumber.trim().toUpperCase(), restoredAt: null },
      select: { id: true }
    });
    if (removed) {
      throw new ClassEnrollmentError("This student was removed from the active school roster. Ask the school administrator to restore the record first.", 409);
    }
    if (requiredJoinCodeHash &&
        (subject.joinCodeHash !== requiredJoinCodeHash || !subject.joinCodeExpiresAt || subject.joinCodeExpiresAt <= new Date())) {
      throw new ClassEnrollmentError("This invitation is invalid, expired, or no longer accepting students.", 409);
    }
    if (subject.gradeStatus !== "DRAFT") {
      throw new ClassEnrollmentError("Class enrollment is closed. The teacher must recall the grades to draft first.", 409);
    }

    const existing = await tx.enrollment.findFirst({
      where: {
        subjectId,
        OR: [
          { studentUserId: student.id },
          { studentNumber: { equals: student.studentNumber, mode: "insensitive" } }
        ]
      },
      select: { id: true, studentUserId: true, studentNumber: true }
    });
    if (existing) {
      if (existing.studentUserId && existing.studentUserId !== student.id) {
        throw new ClassEnrollmentError("This Student ID is already linked to another account. Contact your teacher.", 409);
      }
      if (existing.studentUserId === student.id) {
        return { enrollmentId: existing.id, created: false, linked: false };
      }
      await tx.enrollment.update({ where: { id: existing.id }, data: { studentUserId: student.id } });
      await tx.auditEvent.create({
        data: {
          actorId,
          action: "linked verified student to existing class roster record",
          entity: "enrollment",
          entityId: existing.id
        }
      });
      return { enrollmentId: existing.id, created: false, linked: true };
    }

    const count = await tx.enrollment.count({
      where: { subject: { schoolId, academicYear: subject.academicYear } }
    });
    const cap = SCHOOL_PLAN_LIMITS[subject.school.plan].studentSeats;
    if (count >= cap) throw new ClassEnrollmentError("School plan roster capacity has been reached.", 402);

    const created = await tx.enrollment.create({
      data: {
        subjectId,
        studentUserId: student.id,
        studentName: student.fullName,
        studentNumber: student.studentNumber
      }
    });
    await tx.auditEvent.create({
      data: {
        actorId,
        action: "added verified student to class roster",
        entity: "enrollment",
        entityId: created.id
      }
    });
    return { enrollmentId: created.id, created: true, linked: false };
  } catch (error) {
    if (error instanceof ClassEnrollmentError) throw error;
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      throw new ClassEnrollmentError("This student is already enrolled in this class. Refresh the roster.", 409);
    }
    throw error;
  }
}

export async function enrollVerifiedStudent(
  subjectId: string,
  schoolId: string,
  student: VerifiedStudent,
  actorId: string,
  requiredJoinCodeHash?: string
) {
  return prisma.$transaction(tx =>
    enrollVerifiedStudentInTransaction(tx, subjectId, schoolId, student, actorId, requiredJoinCodeHash)
  );
}

export function classEnrollmentError(error: unknown) {
  if (error instanceof ClassEnrollmentError) return { error: error.message, status: error.status };
  return { error: "Could not update the class roster.", status: 500 };
}
