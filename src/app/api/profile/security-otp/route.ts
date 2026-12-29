import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { emailDeliveryConfigured, sendPortalEmail } from "@/lib/mailer";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";

const MAX_REQUEST_BYTES = 2 * 1024;
const schema = z.object({
  purpose: z.literal("PASSWORD_CHANGE"),
  currentPassword: z.string().min(1).max(100)
});

function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}${"•".repeat(Math.min(Math.max(name.length - 1, 3), 8))}@${domain}`;
}

export async function POST(request: Request) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "Sign in again to request a verification code." }, { status: 401 });
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({
      error: tooLarge
        ? "The verification-code request is too large."
        : "Enter your current password and the required account details."
    }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter your current password and the required account details." }, { status: 400 });
  }
  const { purpose, currentPassword } = parsed.data;
  const throttle = await checkAuthThrottle(request, `profile-security-otp:${user.id}:${purpose}`, 3);
  if (!throttle.allowed) return NextResponse.json({ error: "Too many code requests. Try again in 15 minutes." }, { status: 429 });
  let account: { passwordHash: string; email: string } | null = null;
  const principal = {
    id: user.id,
    schoolId: user.schoolId,
    role: user.role,
    sessionVersion: user.sessionVersion,
    isDemo: user.isDemo
  } as const;
  try {
    account = await withSchoolPrincipalContextTransaction(principal, tx =>
      tx.user.findFirst({
        where: { id: user.id, schoolId: user.schoolId, role: user.role, disabledAt: null, sessionVersion: user.sessionVersion },
        select: { passwordHash: true, email: true }
      })
    );
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your session changed. Sign in again." }, { status: 401 });
    throw cause;
  }
  if (!account || !(await bcrypt.compare(currentPassword, account.passwordHash))) return NextResponse.json({ error: "Your current password is incorrect." }, { status: 401 });
  const target = account.email.toLowerCase();
  if (!emailDeliveryConfigured()) return NextResponse.json({ error: "Email delivery is not configured. Contact the portal administrator." }, { status: 503 });

  const code = randomInt(100000, 1000000).toString();
  const codeHash = await bcrypt.hash(code, 10);
  let issuedOtpId: string | null = null;
  try {
    issuedOtpId = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const currentAccount = await tx.user.findFirst({
        where: {
          id: user.id,
          schoolId: user.schoolId,
          role: user.role,
          disabledAt: null,
          sessionVersion: user.sessionVersion,
          email: target,
          passwordHash: account.passwordHash
        },
        select: { id: true }
      });
      if (!currentAccount) return null;

      await tx.securityOtp.deleteMany({ where: { userId: user.id, purpose, usedAt: null } });
      const created = await tx.securityOtp.create({
        data: { userId: user.id, purpose, target, codeHash, expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
        select: { id: true }
      });
      return created.id;
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your session changed. Sign in again." }, { status: 401 });
    throw cause;
  }
  if (!issuedOtpId) return NextResponse.json({ error: "Your account changed. Sign in again and request a new code." }, { status: 401 });
  try {
    await sendPortalEmail({
      to: target,
      subject: "Your SAGA verification code",
      text: `Your verification code to change your SAGA password is ${code}.\\n\\nIt expires in 10 minutes and can be used once. If you did not request this code, you can ignore this email.`
    });
  } catch (error) {
    try {
      await withSchoolPrincipalContextTransaction(principal, tx =>
        tx.securityOtp.deleteMany({ where: { id: issuedOtpId, userId: user.id, purpose, target, usedAt: null } })
      );
    } catch {
      // A concurrent session revocation can prevent cleanup; this OTP expires
      // after ten minutes and the next issuance replaces outstanding codes.
    }
    console.error("Account security OTP email failed", error);
    return NextResponse.json({ error: "We could not send the verification code. Check the mail settings or try again later." }, { status: 503 });
  }
  return NextResponse.json({ ok: true, message: `A verification code was sent to ${maskEmail(target)}. It expires in 10 minutes.` });
}
