import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

const schema = z.object({
  enrollmentId: z.string(),
  assessmentId: z.string(),
  points: z.number().min(0).nullable(),
  remark: z.enum(["EXCUSED", "ABSENT", "DID_NOT_SUBMIT", "PRESENT"]).nullable().optional()
});

type ScoreResult = { ok: true } | { error: string; status: number };

export async function PUT(request: Request) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 2048);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The score request is too large." : "Invalid score." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Invalid score." }, { status: 400 });

  const points = parsed.data.remark ? null : parsed.data.points;
  const remark = parsed.data.remark ?? null;

  let result: ScoreResult;
  try {
    result = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      // Every lookup and write now uses the context-bearing transaction client.
      const [enrollment, assessment] = await Promise.all([
        tx.enrollment.findFirst({
          where: {
            id: parsed.data.enrollmentId,
            subject: { teacherId: teacher.id, schoolId: teacher.schoolId }
          },
          select: { id: true, subjectId: true }
        }),
        tx.assessment.findFirst({
          where: {
            id: parsed.data.assessmentId,
            subject: { teacherId: teacher.id, schoolId: teacher.schoolId }
          },
          select: {
            id: true,
            subjectId: true,
            title: true,
            maxScore: true,
            activity: { select: { id: true } }
          }
        })
      ]);

      if (!enrollment || !assessment || enrollment.subjectId !== assessment.subjectId) {
        return { error: "Record not found.", status: 404 };
      }

      const isAttendance = assessment.title.toLocaleLowerCase().startsWith("attendance ·");
      if (isAttendance && parsed.data.points !== null) {
        return { error: "Attendance is recorded as present, absent, or excused days, not points.", status: 400 };
      }
      if (parsed.data.points !== null && parsed.data.points > assessment.maxScore) {
        return { error: "Score cannot exceed the maximum points.", status: 400 };
      }
      if (parsed.data.remark === "PRESENT" && !isAttendance) {
        return { error: "Present status is only valid for attendance days.", status: 400 };
      }

      // Serialize every score write against finalization and activity mutations.
      const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
        SELECT "gradeStatus" FROM "Subject"
        WHERE id = ${enrollment.subjectId}
          AND "schoolId" = ${teacher.schoolId}
          AND "teacherId" = ${teacher.id}
        FOR UPDATE
      `;
      if (!locked.length) return { error: "Record not found.", status: 404 };
      if (locked[0].gradeStatus === "VERIFIED") {
        return { error: "This grade record is final. Recall it before changing scores.", status: 409 };
      }

      if (assessment.activity) {
        const activity = await tx.classActivity.findFirst({
          where: { id: assessment.activity.id, subjectId: enrollment.subjectId },
          select: {
            status: true,
            submissions: { where: { enrollmentId: enrollment.id }, select: { id: true } }
          }
        });
        if (!activity || locked[0].gradeStatus !== "DRAFT" ||
            activity.status !== "CLOSED" || activity.submissions.length > 0 || points !== null) {
          return {
            error: "Grade submitted work in Activities. After closing the activity, you can set a status for missing submissions here.",
            status: 409
          };
        }
      }

      await tx.score.upsert({
        where: {
          enrollmentId_assessmentId: {
            enrollmentId: enrollment.id,
            assessmentId: assessment.id
          }
        },
        create: { enrollmentId: enrollment.id, assessmentId: assessment.id, points, remark },
        update: { points, remark }
      });
      await tx.auditEvent.create({
        data: {
          actorId: teacher.id,
          action: remark ? `updated item status ${remark}` : "updated score",
          entity: "score",
          entityId: `${enrollment.id}:${assessment.id}`
        }
      });
      return { ok: true };
    });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    throw error;
  }

  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
