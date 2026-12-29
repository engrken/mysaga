import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { sendPortalEmail } from "@/lib/mailer";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

const MAX_REQUEST_BYTES = 2048;
const schema = z.object({ currentPassword: z.string().min(1).max(100), newPassword: z.string().min(12).max(100), code: z.string().regex(/^\\d{6}$/) });

export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin account changes are not allowed." }, { status: 403 });
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "Sign in again to change your password." }, { status: 401 });
  if (user.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The password request is too large." : "Enter your current password, a new password with at least 12 characters, and the six-digit verification code." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Enter your current password, a new password with at least 12 characters, and the six-digit verification code." }, { status: 400 });

  const throttle = await checkAuthThrottle(request, `profile-password-change:${user.id}`, 5);
  if (!throttle.allowed) return NextResponse.json({ error: "Too many password change attempts. Try again in 15 minutes." }, { status: 429 });

  const principal = {
    id: user.id,
    schoolId: user.schoolId,
    role: user.role,
    sessionVersion: user.sessionVersion,
    isDemo: false
  } as const;
  let snapshot: {
    account: { email: string; emailIdentityChangedAt: Date | null; passwordHash: string } | null;
    otp: { id: string; codeHash: string } | null;
  } | null = null;
  try {
    snapshot = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const account = await tx.user.findFirst({
        where: { id: user.id, schoolId: user.schoolId, role: user.role, disabledAt: null, sessionVersion: user.sessionVersion },
        select: { email: true, emailIdentityChangedAt: true, passwordHash: true }
      });
      const otp = account ? await tx.securityOtp.findFirst({
        where: {
          userId: user.id, purpose: "PASSWORD_CHANGE", target: account.email.toLowerCase(),
          usedAt: null, attempts: { lt: 5 }, expiresAt: { gt: new Date() }
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, codeHash: true }
      }) : null;
      return { account, otp };
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your session changed. Sign in again before changing your password." }, { status: 401 });
    }
    throw cause;
  }
  const account = snapshot.account;
  if (!account || !(await bcrypt.compare(parsed.data.currentPassword, account.passwordHash))) {
    return NextResponse.json({ error: "Your current password is incorrect or your session changed." }, { status: 401 });
  }
  if (await bcrypt.compare(parsed.data.newPassword, account.passwordHash)) {
    return NextResponse.json({ error: "Choose a new password that differs from your current one." }, { status: 400 });
  }

  const otp = snapshot.otp;
  if (!otp) return NextResponse.json({ error: "The verification code is invalid or expired. Request a new code." }, { status: 400 });
  if (!(await bcrypt.compare(parsed.data.code, otp.codeHash))) {
    try {
      await withSchoolPrincipalContextTransaction(principal, tx =>
        tx.securityOtp.updateMany({
          where: { id: otp.id, userId: user.id, purpose: "PASSWORD_CHANGE", usedAt: null, attempts: { lt: 5 } },
          data: { attempts: { increment: 1 } }
        })
      );
    } catch (cause) {
      if (cause instanceof SchoolPrincipalContextError) {
        return NextResponse.json({ error: "Your session changed. Sign in again before changing your password." }, { status: 401 });
      }
      throw cause;
    }
    return NextResponse.json({ error: "The verification code is incorrect." }, { status: 400 });
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  try {
    await withSchoolPrincipalContextTransaction({
      id: user.id, schoolId: user.schoolId, role: user.role,
      sessionVersion: user.sessionVersion, isDemo: false
    }, async tx => {
      const updated = await tx.user.updateMany({
        where: {
          id: user.id, schoolId: user.schoolId, role: user.role,
          disabledAt: null, sessionVersion: user.sessionVersion,
          email: account.email, emailIdentityChangedAt: account.emailIdentityChangedAt,
          passwordHash: account.passwordHash
        },
        data: { passwordHash, passwordChangedAt: new Date() }
      });
      if (updated.count !== 1) throw new Error("PASSWORD_CHANGE_STALE");

      const claimed = await tx.securityOtp.updateMany({
        where: {
          id: otp.id, userId: user.id, purpose: "PASSWORD_CHANGE",
          target: account.email.toLowerCase(), usedAt: null, attempts: { lt: 5 }, expiresAt: { gt: new Date() }
        },
        data: { usedAt: new Date() }
      });
      if (claimed.count !== 1) throw new Error("OTP_INVALID");

      await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
      await tx.securityOtp.deleteMany({ where: { userId: user.id, id: { not: otp.id } } });
      await tx.auditEvent.create({
        data: { actorId: user.id, action: "changed account password", entity: "user", entityId: user.id }
      });
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError || (cause instanceof Error && cause.message === "PASSWORD_CHANGE_STALE")) {
      return NextResponse.json({ error: "Your session changed. Sign in again before changing your password." }, { status: 401 });
    }
    if (cause instanceof Error && cause.message === "OTP_INVALID") {
      return NextResponse.json({ error: "The verification code is invalid or expired. Request a new code." }, { status: 400 });
    }
    throw cause;
  }

  await sendPortalEmail({
    to: account.email,
    subject: "Your SAGA password was changed",
    text: "The password for your SAGA account was changed. If you did not make this change, use password recovery immediately and contact the portal administrator."
  }).catch(() => console.error("SECURITY_EVENT SAGA_PASSWORD_CHANGE_NOTICE_FAILED"));
  return NextResponse.json({ ok: true, message: "Password changed. Please sign in again with your new password." });
}
