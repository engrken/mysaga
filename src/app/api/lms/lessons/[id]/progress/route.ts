import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityHeaders, activityEnrollmentIdentity } from "@/lib/class-activities";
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
  if (student.isDemo || activitiesExplorationOnly || !assertActivitiesWritable("student")) return error("Lesson progress updates are disabled for this account or environment.", 423);
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Check the lesson progress and try again.");
  const { id } = await context.params;
  if (!id || id.length > 128) return error("Lesson not found.", 404);
  const principal = { id: student.id, schoolId: student.schoolId, role: "STUDENT" as const };
  try {
    const result = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const lesson = await tx.lmsLesson.findFirst({
        where: {
          id,
          activity: {
            isPublished: true, type: "LESSON",
            OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }],
            module: { isPublished: true, subject: { schoolId: student.schoolId, enrollments: { some: { OR: activityEnrollmentIdentity(student) } } } }
          }
        },
        select: { id: true, isLocked: true, isPreview: true, prerequisiteId: true, completionTrigger: true }
      });
      if (!lesson) return { failure: "Lesson not found or not available to this student.", status: 404 as const };
      // Serialize progress updates so concurrent requests cannot reduce the saved position.
      await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "LmsLesson" WHERE "id" = ${lesson.id} FOR UPDATE`;
      if (lesson.isLocked && !lesson.isPreview) {
        if (!lesson.prerequisiteId) return { failure: "This lesson is locked.", status: 403 as const };
        const prerequisite = await tx.lmsLessonProgress.findUnique({
          where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.prerequisiteId } }, select: { isCompleted: true }
        });
        if (!prerequisite?.isCompleted) return { failure: "Complete the prerequisite lesson first.", status: 403 as const };
      }
      const existing = await tx.lmsLessonProgress.findUnique({
        where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.id } }, select: { lastScrollPosition: true, isCompleted: true }
      });
      const position = Math.max(existing?.lastScrollPosition ?? 0, parsed.data.lastScrollPosition);
      const completionAllowed = lesson.completionTrigger === "MANUAL"
        ? parsed.data.completed
        : lesson.completionTrigger === "SCROLL_90" ? position >= 0.9 : parsed.data.videoCompleted;
      const saved = await tx.lmsLessonProgress.upsert({
        where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.id } },
        create: { studentId: student.id, lessonId: lesson.id, lastScrollPosition: position, isCompleted: completionAllowed, completedAt: completionAllowed ? new Date() : null },
        update: { lastScrollPosition: position, ...(completionAllowed && !existing?.isCompleted ? { isCompleted: true, completedAt: new Date() } : {}) },
        select: { lessonId: true, isCompleted: true, completedAt: true, lastScrollPosition: true }
      });
      return { saved };
    });
    if (typeof result.failure === "string") return error(result.failure, result.status);
    return reply({ progress: result.saved });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    throw cause;
  }
}
