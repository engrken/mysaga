import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { clearSession, getSession } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextForUpdateTransaction
} from "@/lib/tenant-context";

const MAX_REQUEST_BYTES = 2048;
const schema = z.object({ currentPassword: z.string().min(1).max(100) }).strict();

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" }
  });
}

export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) {
    return reply({ error: "Cross-origin account changes are not allowed." }, 403);
  }

  const user = await getSession();
  if (!user) return reply({ error: "Sign in again to revoke account sessions." }, 401);
  if (user.isDemo) return reply({ error: "This action is unavailable for sample accounts." }, 403);
  if (user.role !== "TEACHER" && user.role !== "STUDENT") {
    return reply({ error: "This account cannot revoke sessions." }, 403);
  }
  if (!Number.isSafeInteger(user.sessionVersion) || user.sessionVersion < 0) {
    return reply({ error: "Your account session is no longer current. Sign in again." }, 401);
  }

  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return reply(
      { error: tooLarge ? "Request body is too large." : "Enter your current password." },
      tooLarge ? 413 : 400
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return reply({ error: "Enter your current password." }, 400);

  const throttle = await checkAuthThrottle(
    request,
    "profile-session-revoke:" + user.id,
    5,
    15 * 60 * 1000,
    "identity"
  );
  if (!throttle.allowed) {
    return reply({ error: "Too many session-revocation attempts. Try again in 15 minutes." }, 429);
  }

  const principal = {
    id: user.id,
    schoolId: user.schoolId,
    role: user.role,
    sessionVersion: user.sessionVersion,
    isDemo: false
  } as const;

  try {
    const outcome = await withSchoolPrincipalContextForUpdateTransaction(principal, async transaction => {
      const account = await transaction.user.findFirst({
        where: {
          id: user.id,
          schoolId: user.schoolId,
          role: user.role,
          disabledAt: null,
          sessionVersion: user.sessionVersion
        },
        select: { passwordHash: true, sessionVersion: true }
      });
      if (!account || !(await bcrypt.compare(parsed.data.currentPassword, account.passwordHash))) {
        return { ok: false as const, status: 401 };
      }

      const updated = await transaction.user.updateMany({
        where: {
          id: user.id,
          schoolId: user.schoolId,
          role: user.role,
          disabledAt: null,
          passwordHash: account.passwordHash,
          sessionVersion: account.sessionVersion
        },
        data: { sessionVersion: { increment: 1 } }
      });
      if (updated.count !== 1) return { ok: false as const, status: 409 };

      await transaction.auditEvent.create({
        data: {
          actorId: user.id,
          action: "revoked all active account sessions",
          entity: "user",
          entityId: user.id
        }
      });
      return { ok: true as const };
    });

    if (!outcome.ok) {
      return outcome.status === 401
        ? reply({ error: "Your current password is incorrect or your session is no longer current." }, 401)
        : reply({ error: "Your account changed during this request. Sign in again and retry." }, 409);
    }

    await clearSession();
    return reply({ ok: true, message: "All active SAGA sessions have been revoked. Sign in again." });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your school account is no longer active. Sign in again." }, 401);
    }
    console.error("Account-wide session revocation failed (details suppressed).");
    return reply({ error: "Unable to revoke account sessions right now." }, 500);
  }
}
