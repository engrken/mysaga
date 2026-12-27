import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { sendPortalEmail } from "@/lib/mailer";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction,
  withSchoolPrincipalForUpdateContextTransaction
} from "@/lib/tenant-context";

const schema = z.object({
  currentPassword: z.string().min(1).max(100),
  newPassword: z.string().min(12).max(100),
  code: z.string().regex(/^\d{6}$/)
});

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" }
  });
}

export async function POST(request: Request) {
  const user = await getSession();
  if (!user) return reply({ error: "Sign in again to change your password." }, 401);
  if (user.isDemo) return reply({ error: "This action is unavailable for sample accounts." }, 403);

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return reply({
      error: "Enter your current password, a new password with at least 12 characters, and the six-digit verification code."
    }, 400);
  }

  const throttle = await checkAuthThrottle(request, `profile-password-change:${user.id}`, 5);
  if (!throttle.allowed) {
    return reply({ error: "Too many password change attempts. Try again in 15 minutes." }, 429);
  }

  const principal = {
    id: user.id,
    schoolId: user.schoolId,
    role: user.role,
    sessionVersion: user.sessionVersion,
    isDemo: false
  } as const;

  try {
    const preflight = await withSchoolPrincipalContextTransaction(principal, async transaction => {
      const account = await transaction.user.findFirst({
        where: { id: user.id, schoolId: user.schoolId, disabledAt: null },
        select: { email: true, emailIdentityChangedAt: true, passwordHash: true }
      });
      if (!account) return null;

      const otp = await transaction.securityOtp.findFirst({
        where: {
          userId: user.id,
          purpose: "PASSWORD_CHANGE",
          target: account.email.toLowerCase(),
          usedAt: null,
          attempts: { lt: 5 },
          expiresAt: { gt: new Date() }
        },
        orderBy: { createdAt: "desc" }
      });
      return { account, otp };
    });

    if (!preflight || !(await bcrypt.compare(parsed.data.currentPassword, preflight.account.passwordHash))) {
      return reply({ error: "Your current password is incorrect." }, 401);
    }
    if (await bcrypt.compare(parsed.data.newPassword, preflight.account.passwordHash)) {
      return reply({ error: "Choose a new password that differs from your current one." }, 400);
    }
    if (!preflight.otp) {
      return reply({ error: "The verification code is invalid or expired. Request a new code." }, 400);
    }

    const otp = preflight.otp;
    const target = preflight.account.email.toLowerCase();
    const now = new Date();
    if (!(await bcrypt.compare(parsed.data.code, otp.codeHash))) {
      const attempt = await withSchoolPrincipalContextTransaction(principal, transaction =>
        transaction.securityOtp.updateMany({
          where: {
            id: otp.id,
            userId: user.id,
            purpose: "PASSWORD_CHANGE",
            target,
            codeHash: otp.codeHash,
            usedAt: null,
            attempts: { lt: 5 },
            expiresAt: { gt: now }
          },
          data: { attempts: { increment: 1 } }
        })
      );
      if (attempt.count !== 1) {
        return reply({ error: "The verification code is invalid or expired. Request a new code." }, 400);
      }
      return reply({ error: "The verification code is incorrect." }, 400);
    }

    const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    const changed = await withSchoolPrincipalForUpdateContextTransaction(principal, async transaction => {
      const updated = await transaction.user.updateMany({
        where: {
          id: user.id,
          schoolId: user.schoolId,
          role: user.role,
          disabledAt: null,
          email: preflight.account.email,
          emailIdentityChangedAt: preflight.account.emailIdentityChangedAt,
          passwordHash: preflight.account.passwordHash,
          sessionVersion: user.sessionVersion
        },
        data: {
          passwordHash,
          passwordChangedAt: now,
          sessionVersion: { increment: 1 }
        }
      });
      if (updated.count !== 1) return false;

      const claimed = await transaction.securityOtp.updateMany({
        where: {
          id: otp.id,
          userId: user.id,
          purpose: "PASSWORD_CHANGE",
          target,
          codeHash: otp.codeHash,
          usedAt: null,
          attempts: { lt: 5 },
          expiresAt: { gt: now }
        },
        data: { usedAt: now }
      });
      if (claimed.count !== 1) throw new Error("OTP_INVALID");

      await transaction.passwordResetToken.deleteMany({ where: { userId: user.id } });
      await transaction.securityOtp.deleteMany({
        where: { userId: user.id, id: { not: otp.id } }
      });
      await transaction.auditEvent.create({
        data: {
          actorId: user.id,
          action: "changed account password",
          entity: "user",
          entityId: user.id
        }
      });
      return true;
    });

    if (!changed) {
      return reply({ error: "Your account changed during this request. Sign in again and retry." }, 409);
    }

    await sendPortalEmail({
      to: preflight.account.email,
      subject: "Your SAGA password was changed",
      text: "The password for your SAGA account was changed. If you did not make this change, use password recovery immediately and contact the portal administrator."
    }).catch(error => console.error("Password change notification failed", error));

    return reply({ ok: true, message: "Password changed. Please sign in again with your new password." });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your school account or session changed. Sign in again and retry." }, 401);
    }
    if (error instanceof Error && error.message === "OTP_INVALID") {
      return reply({ error: "The verification code is invalid or expired. Request a new code." }, 400);
    }
    console.error("Account password change failed (details suppressed).");
    return reply({ error: "Unable to change your password right now." }, 500);
  }
}
