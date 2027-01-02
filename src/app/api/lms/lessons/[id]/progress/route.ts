import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activityHeaders, activityEnrollmentIdentity } from "@/lib/class-activities";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { DEFAULT_JSON_BODY_BYTES, readJsonBodyLimited } from "@/lib/request-body";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);
const inputSchema = z.object({
  lastScrollPosition: z.number().min(0).max(1),
  completed: z.boolean().default(false),
  videoCompleted: z.boolean().default(false)
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo || activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Lesson progress updates are disabled for this account or environment.", 423);
  }
  const parsed = inputSchema.safeParse(await readJsonBodyLimited(request, DEFAULT_JSON_BODY_BYTES).catch(() => null));
  if (!parsed.success) return error("Check the lesson progress and try again.");
  const { id } = await context.params;
  if (!id || id.length > 128) return error("Lesson not found.", 404);

  const lesson = await prisma.lmsLesson.findFirst({
    where: {
      id,
      activity: {
        isPublished: true,
        type: "LESSON",
        OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }],
        module: {
        isPublished: true,
        subject: { schoolId: student.schoolId, enrollments: { some: { OR: activityEnrollmentIdentity(student) } } }
      } }
    },
    select: {
      id: true,
      isLocked: true,
      isPreview: true,
      prerequisiteId: true,
      completionTrigger: true,
      activity: { select: { module: { select: { subject: { select: { id: true } } } } } }
    }
  });
  if (!lesson) return error("Lesson not found or not available to this student.", 404);

  if (lesson.isLocked && !lesson.isPreview) {
    if (!lesson.prerequisiteId) return error("This lesson is locked.", 403);
    const prerequisite = await prisma.lmsLessonProgress.findUnique({
      where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.prerequisiteId } },
      select: { isCompleted: true }
    });
    if (!prerequisite?.isCompleted) return error("Complete the prerequisite lesson first.", 403);
  }

  const existing = await prisma.lmsLessonProgress.findUnique({
    where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.id } },
    select: { lastScrollPosition: true, isCompleted: true }
  });
  const position = Math.max(existing?.lastScrollPosition ?? 0, parsed.data.lastScrollPosition);
  const completionAllowed = lesson.completionTrigger === "MANUAL"
    ? parsed.data.completed
    : lesson.completionTrigger === "SCROLL_90"
      ? position >= 0.9
      : parsed.data.videoCompleted;

  const saved = await prisma.lmsLessonProgress.upsert({
    where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.id } },
    create: {
      studentId: student.id,
      lessonId: lesson.id,
      lastScrollPosition: position,
      isCompleted: completionAllowed,
      completedAt: completionAllowed ? new Date() : null
    },
    update: {
      lastScrollPosition: position,
      ...(completionAllowed && !existing?.isCompleted
        ? { isCompleted: true, completedAt: new Date() }
        : {})
    },
    select: { lessonId: true, isCompleted: true, completedAt: true, lastScrollPosition: true }
  });
  return reply({ progress: saved });
}
