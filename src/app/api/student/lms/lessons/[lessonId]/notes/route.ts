import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { activityHeaders, sanitizeLessonHtml } from "@/lib/class-activities";
import { withStudentLmsContextTransaction, findStudentLmsLessonAccessInTransaction } from "@/lib/student-lms-access";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);
const noteSchema = z.object({ content: z.string().max(50000) });

export async function GET(_request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { lessonId } = await context.params;
  const result = await withStudentLmsContextTransaction(student, async tx => {
    const access = await findStudentLmsLessonAccessInTransaction(tx, student, lessonId);
    if (!access || !access.prerequisiteCompleted) return null;
    const note = await tx.lmsLessonNote.findUnique({
      where: { studentId_lessonId: { studentId: student.id, lessonId: access.lesson.id } },
      select: { content: true, updatedAt: true }
    });
    return { content: note?.content ?? "", updatedAt: note?.updatedAt ?? null, exists: Boolean(note) };
  });
  if (!result) return error("Lesson not found or unavailable.", 404);
  return reply(result);
}

export async function PUT(request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { lessonId } = await context.params;
  const parsed = noteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Lesson notes must be 50,000 characters or fewer.");
  const content = sanitizeLessonHtml(parsed.data.content);

  const result = await withStudentLmsContextTransaction(student, async tx => {
    const access = await findStudentLmsLessonAccessInTransaction(tx, student, lessonId);
    if (!access || !access.prerequisiteCompleted) return null;
    const note = await tx.lmsLessonNote.upsert({
      where: { studentId_lessonId: { studentId: student.id, lessonId: access.lesson.id } },
      create: { studentId: student.id, lessonId: access.lesson.id, content },
      update: { content },
      select: { updatedAt: true }
    });
    return { ok: true as const, updatedAt: note.updatedAt };
  });
  if (!result) return error("Lesson not found or unavailable.", 404);
  return reply(result);
}

export async function DELETE(_request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { lessonId } = await context.params;
  const result = await withStudentLmsContextTransaction(student, async tx => {
    const access = await findStudentLmsLessonAccessInTransaction(tx, student, lessonId);
    if (!access || !access.prerequisiteCompleted) return null;
    await tx.lmsLessonNote.deleteMany({
      where: { studentId: student.id, lessonId: access.lesson.id }
    });
    return { ok: true as const };
  });
  if (!result) return error("Lesson not found or unavailable.", 404);
  return reply(result);
}
