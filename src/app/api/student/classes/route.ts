import { normalizeClassJoinCode, hashClassJoinCode } from "@/lib/class-invite-code";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { enrollVerifiedStudentInTransaction, classEnrollmentError } from "@/lib/class-enrollment";
import { syncGoogleChatEnrollment } from "@/lib/google-chat";

const joinSchema = z.object({ code: z.string().trim().min(12).max(32) });

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const academicYear = params.get("academicYear")?.trim();
  const term = params.get("term")?.trim();
  try {
    const records = await withSchoolPrincipalContextTransaction({ id: student.id, schoolId: student.schoolId, role: "STUDENT" }, tx =>
      tx.enrollment.findMany({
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
    return NextResponse.json({ classes: records.map(row => ({ id: row.id, ...row.subject })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw cause;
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
  const principal = { id: student.id, schoolId: student.schoolId, role: "STUDENT" as const };
  try {
    const access = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const [subject, verified] = await Promise.all([
        tx.subject.findFirst({ where: { schoolId: student.schoolId, joinCodeHash: hash, joinCodeExpiresAt: { gt: new Date() }, gradeStatus: "DRAFT" }, select: { id: true, code: true, title: true } }),
        tx.user.findFirst({ where: { id: student.id, role: "STUDENT", schoolId: student.schoolId, emailVerifiedAt: { not: null } }, select: { id: true, schoolId: true, role: true, fullName: true, studentNumber: true, emailVerifiedAt: true } })
      ]);
      return { subject, verified };
    });
    if (!access.subject) return NextResponse.json({ error: "Invalid or expired invitation code for your school." }, { status: 404 });
    if (!access.verified) return NextResponse.json({ error: "Verify your account before joining a class." }, { status: 403 });
    const result = await withSchoolPrincipalContextTransaction(principal, tx =>
      enrollVerifiedStudentInTransaction(tx, access.subject!.id, student.schoolId, access.verified!, student.id, hash)
    );
    try { await syncGoogleChatEnrollment(result.enrollmentId, student.schoolId); }
    catch { /* Google Chat is optional; SAGA enrollment must still succeed. */ }
    return NextResponse.json({ ...result, class: { code: access.subject.code, title: access.subject.title } }, { status: result.created ? 201 : 200, headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const failure = classEnrollmentError(cause);
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
}
