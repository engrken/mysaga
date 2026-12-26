import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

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

  const linkedIdentity = await withSchoolPrincipalContextTransaction({
    id: student.id,
    schoolId: student.schoolId,
    role: "STUDENT",
    isDemo: student.isDemo
  }, tx => tx.googleIdentity.findUnique({
    where: { userId: student.id },
    select: { schoolId: true, googleEmail: true, emailVerifiedAt: true }
  })).then(identity => ({ kind: "data" as const, identity })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (linkedIdentity.kind === "unauthorized") {
    return NextResponse.json({ error: "A regular signed-in student account is required." }, { status: 403 });
  }
  const identity = linkedIdentity.identity;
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
}
