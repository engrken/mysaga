import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { assertActivitiesActionAllowed, assertActivitiesWritable } from "@/lib/activity-feature-flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_MODULE_UPDATE_REQUEST_BYTES = 4096;
const moduleUpdateSchema = z.object({
  moduleId: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(160)
});

export async function PATCH(request: Request, context: { params: Promise<{ classId: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "Demo teacher accounts are read-only." }, { status: 423 });
  if (!assertActivitiesWritable("teacher")) {
    return NextResponse.json({ error: "LMS editing is disabled while Activities are in read-only mode." }, { status: 423 });
  }
  if (!assertActivitiesActionAllowed("draft")) {
    return NextResponse.json({ error: "Course module changes are disabled in the current Activities mode." }, { status: 423 });
  }

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_MODULE_UPDATE_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The module update request is too large." : "Enter a valid course module title." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = moduleUpdateSchema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid course module title." }, { status: 400 });

  const { classId } = await context.params;
  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: false
    }, async tx => {
      const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
        SELECT "gradeStatus" FROM "Subject"
        WHERE id = ${classId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId}
        FOR UPDATE`;
      if (!locked.length) return { failure: "Class not found.", status: 404 as const };
      if (locked[0].gradeStatus !== "DRAFT") {
        return { failure: "Recall the class record to Draft before editing course modules.", status: 409 as const };
      }

      const courseModule = await tx.lmsModule.findFirst({
        where: { id: parsed.data.moduleId, classId },
        select: { id: true, title: true }
      });
      if (!courseModule) return { failure: "Course module not found in this class.", status: 404 as const };

      if (courseModule.title === parsed.data.title) {
        return { module: { id: courseModule.id, title: courseModule.title } };
      }

      const updated = await tx.lmsModule.update({
        where: { id: courseModule.id },
        data: { title: parsed.data.title },
        select: { id: true, title: true }
      });
      await tx.auditEvent.create({
        data: {
          actorId: teacher.id,
          entity: "lms-module",
          entityId: courseModule.id,
          action: "renamed course module"
        }
      });
      return { module: updated };
    });

    if ("failure" in result) {
      return NextResponse.json({ error: result.failure }, { status: result.status });
    }
    return NextResponse.json({ ok: true, module: result.module });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school account is no longer active. Sign in again." }, { status: 401 });
    const message = cause instanceof Error ? cause.message : "";
    console.error("LMS module update failed:", message);
    return NextResponse.json({ error: "The course module could not be updated. Try again." }, { status: 500 });
  }
}
