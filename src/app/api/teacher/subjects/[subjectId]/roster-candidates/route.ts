import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { enrollVerifiedStudentInTransaction, classEnrollmentError } from "@/lib/class-enrollment";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

type Context = { params: Promise<{ subjectId: string }> };
const studentSchema = z.object({ studentUserId: z.string().min(1).max(128) });

function principalForTeacher(teacher: { id: string; schoolId: string; sessionVersion?: number; isDemo?: boolean }) {
  return { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, sessionVersion: teacher.sessionVersion, isDemo: Boolean(teacher.isDemo) };
}

function failure(error: unknown) {
  if (error instanceof SchoolPrincipalContextError) {
    return NextResponse.json({ error: "Your school account or session changed. Sign in again." }, { status: 401 });
  }
  const result = classEnrollmentError(error);
  return NextResponse.json({ error: result.error }, { status: result.status });
}

export async function GET(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const query = new URL(request.url).searchParams.get("q")?.trim() || "";
  if (query.length < 2 || query.length > 80) return NextResponse.json({ students: [] }, { headers: { "Cache-Control": "private, no-store" } });
  const throttle = await checkAuthThrottle(request, "verified-roster-search:" + teacher.id, 40, 60_000, "identity");
  if (!throttle.allowed) return NextResponse.json({ error: "Too many searches. Please try again shortly." }, { status: 429 });

  try {
    const result = await withSchoolPrincipalContextTransaction(principalForTeacher(teacher), async transaction => {
      const subject = await transaction.subject.findFirst({
        where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
        select: { id: true }
      });
      if (!subject) return null;
      return transaction.user.findMany({
        where: {
          schoolId: teacher.schoolId,
          role: "STUDENT",
          emailVerifiedAt: { not: null },
          studentNumber: { not: null },
          OR: [
            { fullName: { contains: query, mode: "insensitive" } },
            { studentNumber: { contains: query, mode: "insensitive" } },
            { email: { contains: query, mode: "insensitive" } }
          ],
          enrollments: { none: { subjectId } }
        },
        orderBy: { fullName: "asc" },
        take: 20,
        select: { id: true, fullName: true, studentNumber: true }
      });
    });
    if (!result) return NextResponse.json({ error: "Class not found." }, { status: 404 });
    return NextResponse.json({ students: result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const parsed = studentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select a verified student." }, { status: 400 });

  try {
    const result = await withSchoolPrincipalContextTransaction(principalForTeacher(teacher), async transaction => {
      const subject = await transaction.subject.findFirst({
        where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
        select: { id: true }
      });
      if (!subject) return { kind: "missing-class" as const };
      const student = await transaction.user.findFirst({
        where: { id: parsed.data.studentUserId, schoolId: teacher.schoolId, role: "STUDENT", emailVerifiedAt: { not: null } },
        select: { id: true, schoolId: true, role: true, emailVerifiedAt: true, studentNumber: true, fullName: true }
      });
      if (!student) return { kind: "missing-student" as const };
      const enrollment = await enrollVerifiedStudentInTransaction(transaction, subjectId, teacher.schoolId, student, teacher.id);
      return { kind: "joined" as const, enrollment };
    });
    if (result.kind === "missing-class") return NextResponse.json({ error: "Class not found." }, { status: 404 });
    if (result.kind === "missing-student") return NextResponse.json({ error: "Verified student not found in this school." }, { status: 404 });
    return NextResponse.json(result.enrollment, { status: result.enrollment.created ? 201 : 200 });
  } catch (error) {
    return failure(error);
  }
}
