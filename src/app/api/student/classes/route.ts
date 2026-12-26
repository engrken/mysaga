import { normalizeClassJoinCode, hashClassJoinCode } from "@/lib/class-invite-code";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { enrollVerifiedStudentInTransaction, classEnrollmentError } from "@/lib/class-enrollment";
import { syncGoogleChatEnrollment } from "@/lib/google-chat";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

const joinSchema = z.object({ code: z.string().trim().min(12).max(32) });

function principalForStudent(student: { id: string; schoolId: string; sessionVersion?: number; isDemo?: boolean }) {
  return { id: student.id, schoolId: student.schoolId, role: "STUDENT" as const, sessionVersion: student.sessionVersion, isDemo: Boolean(student.isDemo) };
}

function failure(error: unknown) {
  if (error instanceof SchoolPrincipalContextError) {
    return NextResponse.json({ error: "Your school account or session changed. Sign in again." }, { status: 401 });
  }
  const result = classEnrollmentError(error);
  return NextResponse.json({ error: result.error }, { status: result.status });
}

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const academicYear = params.get("academicYear")?.trim();
  const term = params.get("term")?.trim();

  try {
    const records = await withSchoolPrincipalContextTransaction(principalForStudent(student), transaction =>
      transaction.enrollment.findMany({
        where: {
          subject: {
            schoolId: student.schoolId,
            ...(academicYear && /^\d{4}-\d{4}$/.test(academicYear) ? { academicYear } : {}),
            ...(term ? { term: term === "3rd Trimester" ? { in: ["3rd Trimester", "3rd Semester"] } : term } : {})
          },
          OR: [
            { studentUserId: student.id },
            ...(student.studentNumber ? [{ studentUserId: null, studentNumber: { equals: student.studentNumber.trim(), mode: "insensitive" as const } }] : [])
          ]
        },
        orderBy: { subject: { academicYear: "desc" } },
        take: 100,
        select: { id: true, subject: { select: { code: true, title: true, term: true, academicYear: true, isPublished: true } } }
      })
    );
    return NextResponse.json({ classes: records.map(row => ({ id: row.id, ...row.subject })) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const throttle = await checkAuthThrottle(request, "class-join:" + student.id, 10, 60 * 60_000, "identity");
  if (!throttle.allowed) return NextResponse.json({ error: "Too many code attempts. Try again later." }, { status: 429 });
  const parsed = joinSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid 12-character invitation code." }, { status: 400 });
  const code = normalizeClassJoinCode(parsed.data.code);
  if (!code) return NextResponse.json({ error: "Enter a valid 12-character invitation code." }, { status: 400 });
  const hash = hashClassJoinCode(code);

  try {
    const joined = await withSchoolPrincipalContextTransaction(principalForStudent(student), async transaction => {
      const subject = await transaction.subject.findFirst({
        where: {
          schoolId: student.schoolId,
          joinCodeHash: hash,
          joinCodeExpiresAt: { gt: new Date() },
          gradeStatus: "DRAFT"
        },
        select: { id: true, code: true, title: true }
      });
      if (!subject) return null;

      const verified = await transaction.user.findFirst({
        where: { id: student.id, role: "STUDENT", schoolId: student.schoolId, emailVerifiedAt: { not: null } },
        select: { id: true, schoolId: true, role: true, fullName: true, studentNumber: true, emailVerifiedAt: true }
      });
      if (!verified) return { kind: "unverified" as const, subject };

      const result = await enrollVerifiedStudentInTransaction(
        transaction, subject.id, student.schoolId, verified, student.id, hash
      );
      return { kind: "joined" as const, subject, result };
    });
    if (!joined) return NextResponse.json({ error: "Invalid or expired invitation code for your school." }, { status: 404 });
    if (joined.kind === "unverified") return NextResponse.json({ error: "Verify your account before joining a class." }, { status: 403 });

    try { await syncGoogleChatEnrollment(joined.result.enrollmentId, student.schoolId); }
    catch { /* Google Chat is optional; SAGA enrollment must still succeed. */ }
    return NextResponse.json({ ...joined.result, class: { code: joined.subject.code, title: joined.subject.title } },
      { status: joined.result.created ? 201 : 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}
