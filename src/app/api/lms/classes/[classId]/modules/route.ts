import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { assertActivitiesActionAllowed, assertActivitiesWritable } from "@/lib/activity-feature-flags";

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

  const parsed = moduleUpdateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid course module title." }, { status: 400 });

  const { classId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };
  try {
    const result = await withSchoolPrincipalContextTransaction(principal, async tx => {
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

      const updated = await tx.lmsModule.updateMany({
        where: { id: courseModule.id, classId },
        data: { title: parsed.data.title }
      });
      if (updated.count !== 1) return { failure: "Course module not found in this class.", status: 404 as const };
      const module = await tx.lmsModule.findFirst({
        where: { id: courseModule.id, classId },
        select: { id: true, title: true }
      });
      if (!module) return { failure: "Course module not found in this class.", status: 404 as const };

      await tx.auditEvent.create({
        data: {
          actorId: teacher.id,
          entity: "lms-module",
          entityId: courseModule.id,
          action: "renamed course module"
        }
      });
      return { module };
    });

    if ("failure" in result) {
      return NextResponse.json({ error: result.failure }, { status: result.status });
    }
    return NextResponse.json({ ok: true, module: result.module });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401 });
    }
    const message = cause instanceof Error ? cause.message : "";
    console.error("LMS module update failed:", message);
    return NextResponse.json({ error: "The course module could not be updated. Try again." }, { status: 500 });
  }
}
