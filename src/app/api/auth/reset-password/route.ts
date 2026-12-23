import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";

const TERMS_VERSION = "2026-12-17.1";
const schema = z.object({
  token: z.string().min(32).max(200),
  password: z.string().min(12).max(100),
  acknowledgedPrivacyNotice: z.literal(true).optional(),
  acknowledgedTerms: z.literal(true).optional(),
  termsVersion: z.literal(TERMS_VERSION).optional()
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, 4 * 1024);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json(
      { error: tooLarge ? "Request body is too large." : "Use a valid link, a password of at least 12 characters, and accept the required notices." },
      { status: tooLarge ? 413 : 400 }
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Use a valid link, a password of at least 12 characters, and accept the required notices." }, { status: 400 });
  const throttle = await checkAuthThrottle(request, "password-reset-token:" + parsed.data.token, 5);
  if (!throttle.allowed) return NextResponse.json({ error: "Too many attempts. Request a new link." }, { status: 429 });
  const tokenHash = createHash("sha256").update(parsed.data.token).digest("hex");
  const reset = await prisma.passwordResetToken.findFirst({
    where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
    select: {
      id: true, userId: true,
      user: {
        select: {
          role: true, emailIdentityChangedAt: true, emailVerifiedAt: true, disabledAt: true,
          privacyNoticeAcceptedAt: true, termsAcceptedAt: true, termsOfServiceVersion: true
        }
      }
    }
  });
  const invalid = () => NextResponse.json({ error: "This link is invalid or expired. Request a new link or ask your school administrator to resend activation." }, { status: 400 });
  if (!reset || reset.user.disabledAt) return invalid();

  const activation = reset.user.role === "STUDENT"
    && reset.user.emailVerifiedAt === null
    && reset.user.termsOfServiceVersion === "PENDING_STUDENT_ACTIVATION"
    && reset.user.privacyNoticeAcceptedAt === null
    && reset.user.termsAcceptedAt === null;
  if (activation && (
    parsed.data.acknowledgedPrivacyNotice !== true
    || parsed.data.acknowledgedTerms !== true
    || parsed.data.termsVersion !== TERMS_VERSION
  )) {
    return NextResponse.json({ error: "Before activating your account, accept the SAGA Terms of Service and acknowledge the Privacy Notice." }, { status: 400 });
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  try {
    await prisma.$transaction(async tx => {
      const now = new Date();
      const updated = await tx.user.updateMany({
        where: {
          id: reset.userId,
          disabledAt: null,
          emailIdentityChangedAt: reset.user.emailIdentityChangedAt,
          ...(activation ? {
            role: "STUDENT",
            emailVerifiedAt: null,
            termsOfServiceVersion: "PENDING_STUDENT_ACTIVATION",
            privacyNoticeAcceptedAt: null,
            termsAcceptedAt: null
          } : {})
        },
        data: {
          passwordHash,
          passwordChangedAt: now,
          ...(activation ? {
            emailVerifiedAt: now,
            emailIdentityChangedAt: now,
            privacyNoticeAcceptedAt: now,
            termsAcceptedAt: now,
            termsOfServiceVersion: TERMS_VERSION
          } : {})
        }
      });
      if (updated.count !== 1) throw new Error("RESET_EXPIRED");
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: reset.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now }
      });
      if (claimed.count !== 1) throw new Error("RESET_EXPIRED");
      await tx.passwordResetToken.deleteMany({ where: { userId: reset.userId, id: { not: reset.id } } });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "RESET_EXPIRED") return invalid();
    throw error;
  }
  return NextResponse.json({ ok: true, activated: activation });
}
