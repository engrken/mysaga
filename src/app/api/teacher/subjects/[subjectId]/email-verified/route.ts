import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import {
  emailVerifiedGradeNotifications,
  getVerifiedGradeEmailRecipients,
  GradeVerificationEmailError
} from "@/lib/grade-verification-email";
import { SchoolPrincipalContextError } from "@/lib/tenant-context";

type Context = { params: Promise<{ subjectId: string }> };

function failureResponse(cause: unknown) {
  if (cause instanceof GradeVerificationEmailError) {
    return NextResponse.json({ error: cause.message }, { status: cause.statusCode });
  }
  if (cause instanceof SchoolPrincipalContextError) {
    return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401 });
  }
  return NextResponse.json({ error: "Could not process grade-verification email notices. Please try again." }, { status: 500 });
}

export async function GET(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "Grade-verification email is unavailable in the read-only demo." }, { status: 403 });

  const { subjectId } = await context.params;
  try {
    const result = await getVerifiedGradeEmailRecipients({
      subjectId,
      teacherId: teacher.id,
      schoolId: teacher.schoolId,
      isDemo: teacher.isDemo
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return failureResponse(cause);
  }
}

export async function POST(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });

  const { subjectId } = await context.params;
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > 32 * 1024) {
    return NextResponse.json({ error: "The recipient selection is too large." }, { status: 413 });
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: "Invalid recipient selection." }, { status: 400 });
  }
  if (rawBody.length > 32 * 1024) {
    return NextResponse.json({ error: "The recipient selection is too large." }, { status: 413 });
  }

  let enrollmentIds: string[] | undefined;
  if (rawBody.trim()) {
    let body: unknown;
    try { body = JSON.parse(rawBody); }
    catch { return NextResponse.json({ error: "Invalid recipient selection." }, { status: 400 }); }
    const parsed = z.object({
      enrollmentIds: z.array(z.string().trim().min(1)).min(1).max(500)
    }).strict().safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Select at least one student from this class." }, { status: 400 });
    enrollmentIds = parsed.data.enrollmentIds;
    if (new Set(enrollmentIds).size !== enrollmentIds.length) {
      return NextResponse.json({ error: "The recipient selection contains duplicate students." }, { status: 400 });
    }
  }

  try {
    const result = await emailVerifiedGradeNotifications({
      subjectId,
      teacherId: teacher.id,
      schoolId: teacher.schoolId,
      actorId: teacher.id,
      enrollmentIds,
      isDemo: teacher.isDemo
    });
    if (!result.configured) {
      return NextResponse.json({ error: "Email delivery is not configured yet. Contact the portal administrator." }, { status: 503 });
    }
    return NextResponse.json({
      sent: result.sent,
      skipped: result.skipped,
      failed: result.failed,
      pending: result.pending,
      failures: result.failures
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return failureResponse(cause);
  }
}
