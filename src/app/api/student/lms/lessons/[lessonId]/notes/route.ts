import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { activityHeaders, activityEnrollmentIdentity, sanitizeLessonHtml } from "@/lib/class-activities";
import {
  SchoolPrincipalContextError,
  withSchoolContextTransaction,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);
const noteSchema = z.object({ content: z.string().max(50000) });

type Student = { id: string; studentNumber: string | null; schoolId: string; isDemo: boolean };

async function accessibleLesson(
  tx: Prisma.TransactionClient,
  student: Student,
  lessonId: string
) {
  const lesson = await tx.lmsLesson.findFirst({
    where: {
      id: lessonId,
      activity: {
        isPublished: true,
        module: {
          isPublished: true,
          subject: {
            schoolId: student.schoolId,
            enrollments: { some: { OR: activityEnrollmentIdentity(student) } }
          }
        }
      }
    },
    select: { id: true, isLocked: true, isPreview: true, prerequisiteId: true }
  });
  if (!lesson) return null;

  if (lesson.isLocked && !lesson.isPreview) {
    if (!lesson.prerequisiteId) return null;
    const prerequisite = await tx.lmsLessonProgress.findUnique({
      where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.prerequisiteId } },
      select: { isCompleted: true }
    });
    if (!prerequisite?.isCompleted) return null;
  }
  return lesson;
}

/**
 * Demo students retain the existing read-only lesson-note view. Their signed
 * session provides the school scope, while all lookups still bind the current
 * demo User ID and the requested Lesson parent. Mutations explicitly reject
 * demo accounts and use the fully revalidated principal transaction.
 */
function withStudentLessonTransaction<T>(
  student: Student,
  operation: (tx: Prisma.TransactionClient) => Promise<T>
) {
  return student.isDemo
    ? withSchoolContextTransaction(student.schoolId, operation)
    : withSchoolPrincipalContextTransaction({
        id: student.id,
        schoolId: student.schoolId,
        role: "STUDENT",
        isDemo: false
      }, operation);
}

function tenantFailure(cause: unknown) {
  if (cause instanceof SchoolPrincipalContextError) {
    return error("Your school access is no longer active. Sign in again.", 401);
  }
  throw cause;
}

export async function GET(_request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { lessonId } = await context.params;

  try {
    const result = await withStudentLessonTransaction(student, async tx => {
      const lesson = await accessibleLesson(tx, student, lessonId);
      if (!lesson) return null;
      const note = await tx.lmsLessonNote.findUnique({
        where: { studentId_lessonId: { studentId: student.id, lessonId } },
        select: { content: true, updatedAt: true }
      });
      return { content: note?.content ?? "", updatedAt: note?.updatedAt ?? null, exists: Boolean(note) };
    });
    if (!result) return error("Lesson not found or unavailable.", 404);
    return reply(result);
  } catch (cause) {
    return tenantFailure(cause);
  }
}

export async function PUT(request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts are read-only.", 423);

  const parsed = noteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Lesson notes must be 50,000 characters or fewer.");
  const content = sanitizeLessonHtml(parsed.data.content);
  const { lessonId } = await context.params;

  try {
    const updatedAt = await withStudentLessonTransaction(student, async tx => {
      const lesson = await accessibleLesson(tx, student, lessonId);
      if (!lesson) return null;
      const note = await tx.lmsLessonNote.upsert({
        where: { studentId_lessonId: { studentId: student.id, lessonId } },
        create: { studentId: student.id, lessonId, content },
        update: { content },
        select: { updatedAt: true }
      });
      return note.updatedAt;
    });
    if (!updatedAt) return error("Lesson not found or unavailable.", 404);
    return reply({ ok: true, updatedAt });
  } catch (cause) {
    return tenantFailure(cause);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts are read-only.", 423);
  const { lessonId } = await context.params;

  try {
    const deleted = await withStudentLessonTransaction(student, async tx => {
      const lesson = await accessibleLesson(tx, student, lessonId);
      if (!lesson) return null;
      const result = await tx.lmsLessonNote.deleteMany({
        where: { studentId: student.id, lessonId }
      });
      return result.count;
    });
    if (deleted === null) return error("Lesson not found or unavailable.", 404);
    return reply({ ok: true });
  } catch (cause) {
    return tenantFailure(cause);
  }
}
