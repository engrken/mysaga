import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function maskEmail(value: string) {
  const [local, domain] = value.split("@");
  if (!local || !domain) return null;
  return (local.slice(0, 1) || "*") + "***@" + domain;
}

export async function GET() {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo) {
    return NextResponse.json({ error: "A regular signed-in student account is required." }, { status: 403 });
  }

  try {
    const identity = await withSchoolPrincipalContextTransaction({
      id: student.id,
      schoolId: student.schoolId,
      role: "STUDENT",
      isDemo: student.isDemo
    }, tx => tx.googleIdentity.findFirst({
      where: {
        userId: student.id,
        schoolId: student.schoolId
      },
      select: { schoolId: true, googleEmail: true, emailVerifiedAt: true }
    }));

    const linked = Boolean(
      identity &&
      identity.schoolId === student.schoolId &&
      identity.googleEmail &&
      identity.emailVerifiedAt
    );

    return NextResponse.json({
      linked,
      googleEmail: linked ? maskEmail(identity!.googleEmail) : null,
      canLink: Boolean(student.emailVerifiedAt),
      reason: !student.emailVerifiedAt ? "SAGA_EMAIL_NOT_VERIFIED" : null
    }, {
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        Pragma: "no-cache",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return NextResponse.json(
        { error: "The student account is no longer available." },
        { status: 403, headers: { "Cache-Control": "private, no-store, max-age=0" } }
      );
    }
    throw error;
  }
}
