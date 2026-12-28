import { normalizeClassJoinCode, hashClassJoinCode } from "@/lib/class-invite-code";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { enrollVerifiedStudentInTransaction, classEnrollmentError } from "@/lib/class-enrollment";
import { syncGoogleChatEnrollment } from "@/lib/google-chat";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

const joinSchema = z.object({ code: z.string().trim().min(12).max(32) });
const MAX_JOIN_REQUEST_BYTES = 2048;

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const academicYear = params.get("academicYear")?.trim();
  const term = params.get("term")?.trim();
  const records = await prisma.enrollment.findMany({
    where: { subject: { schoolId: student.schoolId, ...(academicYear && /^\\d{4}-\\d{4}$/.test(academicYear) ? { academicYear } : {}), ...(term ? { term: term === "3rd Trimester" ? { in: ["3rd Trimester", "3rd Semester"] } : term } : {}) }, OR: [
      { studentUserId: student.id },
      ...(student.studentNumber ? [{ studentUserId: null, studentNumber: { equals: student.studentNumber.trim(), mode: "insensitive" as const } }] : [])
    ] },
    orderBy: { subject: { academicYear: "desc" } }, take: 100,
    select: {
      id: true, subject: { select: { code: true, title: true, term: true, academicYear: true, isPublished: true } }
    }
  });
  return NextResponse.json({ classes: records.map(row => ({ id: row.id, ...row.subject })) },
    { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin class enrollment is not allowed." }, { status: 403 });
  }
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (student.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });

  const throttle = await checkAuthThrottle(request, "class-join:" + student.id, 10, 60 * 60_000, "identity");
  if (!throttle.allowed) return NextResponse.json({ error: "Too many code attempts. Try again later." }, { status: 429 });

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_JOIN_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({
      error: tooLarge ? "The invitation request is too large." : "Enter a valid 12-character invitation code."
    }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = joinSchema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid 12-character invitation code." }, { status: 400 });
  const code = normalizeClassJoinCode(parsed.data.code);
  if (!code) return NextResponse.json({ error: "Enter a valid 12-character invitation code." }, { status: 400 });
  const hash = hashClassJoinCode(code);

  try {
    const outcome = await withSchoolPrincipalContextTransaction({
      id: student.id,
      schoolId: student.schoolId,
      role: "STUDENT",
      sessionVersion: student.sessionVersion,
      isDemo: false
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { schoolId: student.schoolId, joinCodeHash: hash, joinCodeExpiresAt: { gt: new Date() }, gradeStatus: "DRAFT" },
        select: { id: true, code: true, title: true }
      });
      if (!subject) return { kind: "invalid-code" as const };

      const verified = await tx.user.findFirst({
        where: { id: student.id, role: "STUDENT", schoolId: student.schoolId, emailVerifiedAt: { not: null }, disabledAt: null, sessionVersion: student.sessionVersion },
        select: { id: true, schoolId: true, role: true, fullName: true, studentNumber: true, emailVerifiedAt: true }
      });
      if (!verified) return { kind: "unverified" as const };

      const result = await enrollVerifiedStudentInTransaction(
        tx, subject.id, student.schoolId, verified, student.id, hash
      );
      return { kind: "enrolled" as const, result, subject };
    });

    if (outcome.kind === "invalid-code") {
      return NextResponse.json({ error: "Invalid or expired invitation code for your school." }, { status: 404 });
    }
    if (outcome.kind === "unverified") {
      return NextResponse.json({ error: "Verify your account before joining a class." }, { status: 403 });
    }

    try { await syncGoogleChatEnrollment(outcome.result.enrollmentId, student.schoolId); }
    catch { /* Google Chat is optional; SAGA enrollment must still succeed. */ }

    return NextResponse.json({ ...outcome.result, class: { code: outcome.subject.code, title: outcome.subject.title } },
      { status: outcome.result.created ? 201 : 200, headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school account is no longer active. Sign in again." }, { status: 401 });
    }
    const failure = classEnrollmentError(cause);
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
}
