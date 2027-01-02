import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activityEnrollmentIdentity, activityHeaders, sanitizeLessonHtml } from "@/lib/class-activities";
import { DEFAULT_JSON_BODY_BYTES, readJsonBodyLimited } from "@/lib/request-body";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);
const noteSchema = z.object({ content: z.string().max(50000) });

async function accessibleLesson(student: { id: string; studentNumber: string | null; schoolId: string }, lessonId: string) {
  const lesson = await prisma.lmsLesson.findFirst({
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
    const prerequisite = await prisma.lmsLessonProgress.findUnique({
      where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.prerequisiteId } },
      select: { isCompleted: true }
    });
    if (!prerequisite?.isCompleted) return null;
  }
  return lesson;
}

export async function GET(_request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { lessonId } = await context.params;
  const lesson = await accessibleLesson(student, lessonId);
  if (!lesson) return error("Lesson not found or unavailable.", 404);
  const note = await prisma.lmsLessonNote.findUnique({
    where: { studentId_lessonId: { studentId: student.id, lessonId } },
    select: { content: true, updatedAt: true }
  });
  return reply({ content: note?.content ?? "", updatedAt: note?.updatedAt ?? null, exists: Boolean(note) });
}

export async function PUT(request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { lessonId } = await context.params;
  const lesson = await accessibleLesson(student, lessonId);
  if (!lesson) return error("Lesson not found or unavailable.", 404);
  const parsed = noteSchema.safeParse(await readJsonBodyLimited(request, DEFAULT_JSON_BODY_BYTES).catch(() => null));
  if (!parsed.success) return error("Lesson notes must be 50,000 characters or fewer.");
  const content = sanitizeLessonHtml(parsed.data.content);
  const note = await prisma.lmsLessonNote.upsert({
    where: { studentId_lessonId: { studentId: student.id, lessonId } },
    create: { studentId: student.id, lessonId, content },
    update: { content },
    select: { updatedAt: true }
  });
  return reply({ ok: true, updatedAt: note.updatedAt });
}


export async function DELETE(_request: Request, context: { params: Promise<{ lessonId: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { lessonId } = await context.params;
  const lesson = await accessibleLesson(student, lessonId);
  if (!lesson) return error("Lesson not found or unavailable.", 404);
  await prisma.lmsLessonNote.deleteMany({
    where: { studentId: student.id, lessonId }
  });
  return reply({ ok: true });
}
