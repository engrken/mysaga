import { NextResponse } from "next/server";
import { clearSession, getSession } from "@/lib/auth";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { withSchoolContextTransaction } from "@/lib/tenant-context";

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

/** Signs the current account out everywhere by retiring its session version. */
export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) return reply({ error: "Cross-origin account changes are not allowed." }, 403);

  const user = await getSession();
  if (!user) return reply({ error: "Sign in again to sign out your other devices." }, 401);
  if (user.isDemo) return reply({ error: "This action is unavailable for sample accounts." }, 403);

  await withSchoolContextTransaction(user.schoolId, async tx => {
    await tx.user.update({
      where: { id: user.id, schoolId: user.schoolId },
      data: { sessionVersion: { increment: 1 } }
    });
    await tx.auditEvent.create({
      data: { actorId: user.id, action: "signed out of all devices", entity: "user", entityId: user.id }
    });
  });

  await clearSession();
  return reply({ ok: true });
}
