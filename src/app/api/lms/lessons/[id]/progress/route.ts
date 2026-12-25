import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { withStudentLmsContextTransaction, findStudentLmsLessonAccessInTransaction } from "@/lib/student-lms-access";
import { activityHeaders } from "@/lib/class-activities";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";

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
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Check the lesson progress and try again.");
  const { id } = await context.params;
  if (!id || id.length > 128) return error("Lesson not found.", 404);

  const result = await withStudentLmsContextTransaction(student, async tx => {
    const access = await findStudentLmsLessonAccessInTransaction(tx, student, id, { requireAvailable: true });
    if (!access) return { kind: "not-found" as const };
    if (access.lesson.isLocked && !access.lesson.isPreview && !access.prerequisiteCompleted) {
      return {
        kind: "locked" as const,
        missingPrerequisite: !access.lesson.prerequisiteId
      };
    }

    const existing = await tx.lmsLessonProgress.findUnique({
      where: { studentId_lessonId: { studentId: student.id, lessonId: access.lesson.id } },
      select: { lastScrollPosition: true, isCompleted: true }
    });
    const position = Math.max(existing?.lastScrollPosition ?? 0, parsed.data.lastScrollPosition);
    const completionAllowed = access.lesson.completionTrigger === "MANUAL"
      ? parsed.data.completed
      : access.lesson.completionTrigger === "SCROLL_90"
        ? position >= 0.9
        : parsed.data.videoCompleted;

    const saved = await tx.lmsLessonProgress.upsert({
      where: { studentId_lessonId: { studentId: student.id, lessonId: access.lesson.id } },
      create: {
        studentId: student.id,
        lessonId: access.lesson.id,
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
    return { kind: "saved" as const, progress: saved };
  });

  if (!result || result.kind === "not-found") return error("Lesson not found or not available to this student.", 404);
  if (result.kind === "locked") {
    return error(result.missingPrerequisite ? "This lesson is locked." : "Complete the prerequisite lesson first.", 403);
  }
  return reply({ progress: result.progress });
}
