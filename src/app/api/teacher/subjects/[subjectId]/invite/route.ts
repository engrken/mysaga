import { generateClassJoinCode, hashClassJoinCode, formatClassJoinCode } from "@/lib/class-invite-code";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

type Context = { params: Promise<{ subjectId: string }> };

export async function GET(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "Class invitations are unavailable in the read-only demo." }, { status: 403 });
  const { subjectId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };

  try {
    const subject = await withSchoolPrincipalContextTransaction(principal, tx =>
      tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, gradeStatus: true, joinCodeHash: true, joinCodeExpiresAt: true }
      })
    );
    if (!subject) return NextResponse.json({ error: "Class not found." }, { status: 404 });
    return NextResponse.json({
      active: Boolean(subject.joinCodeHash && subject.joinCodeExpiresAt && subject.joinCodeExpiresAt > new Date() && subject.gradeStatus === "DRAFT"),
      expiresAt: subject.joinCodeExpiresAt
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401 });
    }
    throw cause;
  }
}

export async function POST(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });
  const { subjectId } = await context.params;
  const throttle = await checkAuthThrottle(request, "class-invite-rotation:" + teacher.id, 15, 60 * 60_000, "identity");
  if (!throttle.allowed) return NextResponse.json({ error: "Too many invitation resets. Try again later." }, { status: 429 });

  const code = generateClassJoinCode();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60_000);
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };
  try {
    const result = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, gradeStatus: true }
      });
      if (!subject) return { kind: "not-found" as const };
      if (subject.gradeStatus !== "DRAFT") return { kind: "locked" as const };

      const updated = await tx.subject.updateMany({
        where: { id: subject.id, teacherId: teacher.id, schoolId: teacher.schoolId, gradeStatus: "DRAFT" },
        data: { joinCodeHash: hashClassJoinCode(code), joinCodeExpiresAt: expiresAt }
      });
      if (updated.count !== 1) return { kind: "locked" as const };
      await tx.auditEvent.create({
        data: { actorId: teacher.id, action: "issued or rotated class enrollment code", entity: "subject", entityId: subject.id }
      });
      return { kind: "created" as const };
    });

    if (result.kind === "not-found") return NextResponse.json({ error: "Class not found." }, { status: 404 });
    if (result.kind === "locked") return NextResponse.json({ error: "Recall the class to draft before enabling invitations." }, { status: 409 });
    return NextResponse.json({ code: formatClassJoinCode(code), expiresAt }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401 });
    }
    throw cause;
  }
}

export async function DELETE(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });
  const { subjectId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };

  try {
    const deleted = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true }
      });
      if (!subject) return false;
      const updated = await tx.subject.updateMany({
        where: { id: subject.id, teacherId: teacher.id, schoolId: teacher.schoolId },
        data: { joinCodeHash: null, joinCodeExpiresAt: null }
      });
      if (updated.count !== 1) return false;
      await tx.auditEvent.create({
        data: { actorId: teacher.id, action: "revoked class enrollment code", entity: "subject", entityId: subject.id }
      });
      return true;
    });
    if (!deleted) return NextResponse.json({ error: "Class not found." }, { status: 404 });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401 });
    }
    throw cause;
  }
}
