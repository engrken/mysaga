import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { emailDeliveryConfigured, sendPortalEmail } from "@/lib/mailer";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  SchoolPrincipalContextError,
  withSchoolContextTransaction,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

const schema = z.object({
  purpose: z.literal("PASSWORD_CHANGE"),
  currentPassword: z.string().min(1).max(100)
});

function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}${"•".repeat(Math.min(Math.max(name.length - 1, 3), 8))}@${domain}`;
}

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" }
  });
}

export async function POST(request: Request) {
  const user = await getSession();
  if (!user) return reply({ error: "Sign in again to request a verification code." }, 401);
  if (user.isDemo) return reply({ error: "This action is unavailable for sample accounts." }, 403);

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return reply({ error: "Enter your current password and the required account details." }, 400);
  }

  const { purpose, currentPassword } = parsed.data;
  const throttle = await checkAuthThrottle(request, `profile-security-otp:${user.id}:${purpose}`, 3);
  if (!throttle.allowed) return reply({ error: "Too many code requests. Try again in 15 minutes." }, 429);

  const principal = {
    id: user.id,
    schoolId: user.schoolId,
    role: user.role,
    sessionVersion: user.sessionVersion,
    isDemo: false
  } as const;

  try {
    const account = await withSchoolPrincipalContextTransaction(principal, transaction =>
      transaction.user.findFirst({
        where: { id: user.id, schoolId: user.schoolId, disabledAt: null },
        select: { passwordHash: true, email: true, emailIdentityChangedAt: true }
      })
    );
    if (!account || !(await bcrypt.compare(currentPassword, account.passwordHash))) {
      return reply({ error: "Your current password is incorrect." }, 401);
    }
    if (!emailDeliveryConfigured()) {
      return reply({ error: "Email delivery is not configured. Contact the portal administrator." }, 503);
    }

    const code = randomInt(100000, 1000000).toString();
    const codeHash = await bcrypt.hash(code, 10);
    const target = account.email.toLowerCase();
    const otp = await withSchoolPrincipalContextTransaction(principal, async transaction => {
      const currentAccount = await transaction.user.findFirst({
        where: {
          id: user.id,
          schoolId: user.schoolId,
          email: account.email,
          emailIdentityChangedAt: account.emailIdentityChangedAt,
          passwordHash: account.passwordHash,
          disabledAt: null
        },
        select: { id: true }
      });
      if (!currentAccount) throw new SchoolPrincipalContextError();

      await transaction.securityOtp.deleteMany({
        where: { userId: user.id, purpose, usedAt: null }
      });
      return transaction.securityOtp.create({
        data: {
          userId: user.id,
          purpose,
          target,
          codeHash,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000)
        },
        select: { id: true }
      });
    });

    try {
      await sendPortalEmail({
        to: target,
        subject: "Your SAGA verification code",
        text: `Your verification code to change your SAGA password is ${code}.\n\nIt expires in 10 minutes and can be used once. If you did not request this code, you can ignore this email.`
      });
    } catch (error) {
      // Cleanup is intentionally limited to the exact OTP created above. It
      // does not delete a newer code that may have been issued concurrently.
      await withSchoolContextTransaction(user.schoolId, transaction =>
        transaction.securityOtp.deleteMany({
          where: { id: otp.id, userId: user.id, purpose, target, usedAt: null }
        })
      ).catch(() => ({ count: 0 }));
      console.error("Account security OTP email failed", error);
      return reply({ error: "We could not send the verification code. Check the mail settings or try again later." }, 503);
    }

    return reply({
      ok: true,
      message: `A verification code was sent to ${maskEmail(target)}. It expires in 10 minutes.`
    });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your school account or session changed. Sign in again and retry." }, 401);
    }
    console.error("Account security OTP request failed (details suppressed).");
    return reply({ error: "Unable to send a verification code right now." }, 500);
  }
}
