import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const schema = z.object({ releaseAnswers: z.boolean() });

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return json({ error: "Unauthorized." }, 401);
  if (teacher.isDemo) return json({ error: "Demo teacher accounts are read-only." }, 423);
  if (!assertActivitiesWritable("teacher")) {
    return json({ error: "LMS settings are read-only right now." }, 423);
  }

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 2048);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return json({ error: tooLarge ? "The answer-release request is too large." : "Choose whether answer-key review should be released." }, tooLarge ? 413 : 400);
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return json({ error: "Choose whether answer-key review should be released." }, 400);

  const { id } = await context.params;
  if (!id || id.length > 128) return json({ error: "Invalid quiz." }, 400);

  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      const quiz = await tx.lmsQuiz.findUnique({
        where: { id },
        select: {
          id: true,
          releaseAnswers: true,
          activity: {
            select: {
              type: true,
              module: { select: { classId: true } }
            }
          }
        }
      });
      if (!quiz || quiz.activity.type !== "QUIZ") {
        return { failure: "Quiz not found.", status: 404 as const };
      }

      const ownedClass = await tx.subject.findFirst({
        where: {
          id: quiz.activity.module.classId,
          teacherId: teacher.id,
          schoolId: teacher.schoolId
        },
        select: { id: true }
      });
      if (!ownedClass) return { failure: "Quiz not found.", status: 404 as const };

      const updated = await tx.lmsQuiz.update({
        where: { id: quiz.id },
        data: { releaseAnswers: parsed.data.releaseAnswers },
        select: { releaseAnswers: true }
      });
      return { releaseAnswers: updated.releaseAnswers };
    });

    if ("failure" in result) return json({ error: result.failure }, result.status);
    return json({
      ok: true,
      releaseAnswers: result.releaseAnswers,
      message: result.releaseAnswers
        ? "Answer-key review is now enabled for fully graded student attempts."
        : "Answer-key review is now hidden from student result pages."
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return json({ error: "Unauthorized." }, 401);
    console.error("LMS quiz answer release update failed:", cause);
    return json({ error: "The answer-release setting could not be updated. Try again." }, 500);
  }
}
