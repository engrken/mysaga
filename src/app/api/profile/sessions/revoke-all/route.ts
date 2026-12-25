import { NextResponse } from "next/server";
import { clearSession, getSession } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Request origin is invalid." }, { status: 403, headers });
  }

  const user = await getSession();
  if (!user) {
    return NextResponse.json({ error: "Sign in again to revoke account sessions." }, { status: 401, headers });
  }
  if (user.isDemo) {
    return NextResponse.json({ error: "Sample accounts do not support account-wide session revocation." }, { status: 403, headers });
  }

  const throttle = await checkAuthThrottle(request, "profile-session-revocation:" + user.id, 3, 15 * 60 * 1000, "identity");
  if (!throttle.allowed) {
    return NextResponse.json({ error: "Too many session-revocation requests. Try again later." }, { status: 429, headers });
  }

  const updated = await prisma.$transaction(async tx => {
    const result = await tx.user.updateMany({
      where: { id: user.id, schoolId: user.schoolId, disabledAt: null },
      data: { sessionVersion: { increment: 1 } }
    });
    if (result.count !== 1) return result;

    await tx.auditEvent.create({
      data: {
        actorId: user.id,
        action: "revoked all active account sessions",
        entity: "user-session",
        entityId: user.id
      }
    });
    return result;
  });
  if (updated.count !== 1) {
    return NextResponse.json({ error: "The account is no longer available." }, { status: 401, headers });
  }

  await clearSession();
  return NextResponse.json({
    ok: true,
    message: "All active sessions have been revoked. Sign in again to continue."
  }, { headers });
}
