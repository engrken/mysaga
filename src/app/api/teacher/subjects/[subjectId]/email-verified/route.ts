import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { emailVerifiedGradeNotifications, getVerifiedGradeEmailRecipients } from "@/lib/grade-verification-email";
import { prisma } from "@/lib/prisma";
import { InvalidRequestBodyError, readTextBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";

type Context = { params: Promise<{ subjectId: string }> };

export async function GET(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const subject = await prismaSubjectExists(subjectId, teacher.id, teacher.schoolId);
  if (!subject) return NextResponse.json({ error: "Class not found." }, { status: 404 });
  if (subject.gradeStatus !== "VERIFIED") {
    return NextResponse.json({ error: "Student notices are available only after the teacher finalizes the class." }, { status: 409 });
  }
  try {
    const result = await getVerifiedGradeEmailRecipients({
      subjectId, teacherId: teacher.id, schoolId: teacher.schoolId
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load student email recipients. Please try again." }, { status: 500 });
  }
}

export async function POST(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const subject = await prismaSubjectExists(subjectId, teacher.id, teacher.schoolId);
  if (!subject) return NextResponse.json({ error: "Class not found." }, { status: 404 });
  if (subject.gradeStatus !== "VERIFIED") {
    return NextResponse.json({ error: "Email is available only after the teacher finalizes the class." }, { status: 409 });
  }

  let rawBody: string;
  try {
    rawBody = await readTextBodyLimited(request, 128_000);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: "The recipient selection is too large." }, { status: 413 });
    }
    if (error instanceof InvalidRequestBodyError) {
      return NextResponse.json({ error: "Invalid recipient selection." }, { status: 400 });
    }
    throw error;
  }
  let enrollmentIds: string[] | undefined;
  if (rawBody.trim()) {
    let body: unknown;
    try { body = JSON.parse(rawBody); }
    catch { return NextResponse.json({ error: "Invalid recipient selection." }, { status: 400 }); }
    const parsed = z.object({
      enrollmentIds: z.array(z.string().trim().min(1)).min(1).max(500)
    }).safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Select at least one student from this class." }, { status: 400 });
    enrollmentIds = parsed.data.enrollmentIds;
    if (new Set(enrollmentIds).size !== enrollmentIds.length) {
      return NextResponse.json({ error: "The recipient selection contains duplicate students." }, { status: 400 });
    }
    const enrolled = await prisma.enrollment.findMany({
      where: { subjectId, id: { in: enrollmentIds } },
      select: { id: true }
    });
    if (enrolled.length !== enrollmentIds.length) {
      return NextResponse.json({ error: "One or more selected students are not enrolled in this class." }, { status: 400 });
    }
  }

  try {
    const result = await emailVerifiedGradeNotifications({
      subjectId, teacherId: teacher.id, schoolId: teacher.schoolId, actorId: teacher.id, enrollmentIds
    });
    if (!result.configured) {
      return NextResponse.json({ error: "Email delivery is not configured yet. Contact the portal administrator." }, { status: 503 });
    }
    return NextResponse.json({ sent: result.sent, skipped: result.skipped, failed: result.failed, pending: result.pending, failures: result.failures });
  } catch {
    return NextResponse.json({ error: "Could not send grade-verification notifications. Please try again." }, { status: 500 });
  }
}

async function prismaSubjectExists(subjectId: string, teacherId: string, schoolId: string) {
  return prisma.subject.findFirst({
    where: { id: subjectId, teacherId, schoolId },
    select: { id: true, gradeStatus: true }
  });
}
