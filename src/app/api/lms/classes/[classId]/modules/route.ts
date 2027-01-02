import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { assertActivitiesActionAllowed, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { DEFAULT_JSON_BODY_BYTES, readJsonBodyLimited } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const parsed = moduleUpdateSchema.safeParse(await readJsonBodyLimited(request, DEFAULT_JSON_BODY_BYTES).catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid course module title." }, { status: 400 });

  const { classId } = await context.params;
  try {
    const result = await prisma.$transaction(async tx => {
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
    const message = cause instanceof Error ? cause.message : "";
    console.error("LMS module update failed:", message);
    return NextResponse.json({ error: "The course module could not be updated. Try again." }, { status: 500 });
  }
}
