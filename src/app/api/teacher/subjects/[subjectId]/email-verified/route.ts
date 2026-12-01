import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { emailVerifiedGradeNotifications } from "@/lib/grade-verification-email";
import { prisma } from "@/lib/prisma";

type Context = { params: Promise<{ subjectId: string }> };

export async function POST(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const subject = await prismaSubjectExists(subjectId, teacher.id, teacher.schoolId);
  if (!subject) return NextResponse.json({ error: "Class not found." }, { status: 404 });
  if (subject.gradeStatus !== "VERIFIED") {
    return NextResponse.json({ error: "Email is available only after the teacher finalizes the class." }, { status: 409 });
  }
  try {
    const result = await emailVerifiedGradeNotifications({
      subjectId, teacherId: teacher.id, schoolId: teacher.schoolId, actorId: teacher.id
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
