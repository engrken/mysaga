import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { activityHeaders, activityEnrollmentIdentity } from "@/lib/class-activities";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);
const MAX_REQUEST_BYTES = 2048;
const inputSchema = z.object({
  lastScrollPosition: z.number().min(0).max(1),
  completed: z.boolean().default(false),
  videoCompleted: z.boolean().default(false)
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (isCrossOriginMutation(request)) return error("Cross-origin progress updates are not allowed.", 403);
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo || activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Lesson progress updates are disabled for this account or environment.", 423);
  }

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The progress request is too large." : "Check the lesson progress and try again.", tooLarge ? 413 : 400);
  }
  const parsed = inputSchema.safeParse(rawBody);
  if (!parsed.success) return error("Check the lesson progress and try again.");
  const { id } = await context.params;
  if (!id || id.length > 128) return error("Lesson not found.", 404);

  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: student.id,
      schoolId: student.schoolId,
      role: "STUDENT",
      sessionVersion: student.sessionVersion,
      isDemo: false
    }, async tx => {
      const lesson = await tx.lmsLesson.findFirst({
        where: {
          id,
          activity: {
            isPublished: true,
            type: "LESSON",
            OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }],
            module: {
              isPublished: true,
              subject: {
                schoolId: student.schoolId,
                enrollments: { some: { OR: activityEnrollmentIdentity(student) } }
              }
            }
          }
        },
        select: {
          id: true,
          isLocked: true,
          isPreview: true,
          prerequisiteId: true,
          completionTrigger: true
        }
      });
      if (!lesson) return { kind: "not-found" as const };

      if (lesson.isLocked && !lesson.isPreview) {
        if (!lesson.prerequisiteId) return { kind: "locked-no-prerequisite" as const };
        const prerequisite = await tx.lmsLessonProgress.findUnique({
          where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.prerequisiteId } },
          select: { isCompleted: true }
        });
        if (!prerequisite?.isCompleted) return { kind: "locked" as const };
      }

      const existing = await tx.lmsLessonProgress.findUnique({
        where: { studentId_lessonId: { studentId: student.id, lessonId: lesson.id } },
        select: { lastScrollPosition: true, isCompleted: true }
      });
      const position = Math.max(existing?.lastScrollPosition ?? 0, parsed.data.lastScrollPosition);
      const completionAllowed = lesson.completionTrigger === "MANUAL"
        ? parsed.data.completed
        : lesson.completionTrigger === "SCROLL_90"
          ? position >= 0.9
          : parsed.data.videoCompleted;

      const saved = await tx.lmsLessonProgress.upsert({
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
      return { kind: "saved" as const, progress: saved };
    });

    if (result.kind === "not-found") return error("Lesson not found or not available to this student.", 404);
    if (result.kind === "locked-no-prerequisite") return error("This lesson is locked.", 403);
    if (result.kind === "locked") return error("Complete the prerequisite lesson first.", 403);
    return reply({ progress: result.progress });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return error("Your school account is no longer active. Sign in again.", 401);
    }
    throw cause;
  }
}
