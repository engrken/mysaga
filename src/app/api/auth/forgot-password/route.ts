import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { emailDeliveryConfigured, sendPortalEmail } from "@/lib/mailer";
import { issuePublicPasswordRecoveryToken, removePublicPasswordRecoveryToken } from "@/lib/tenant-context";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { portalAppUrl } from "@/lib/portal-links";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";

const schema = z.object({ schoolId: z.string().trim().min(1).max(255), email: z.string().trim().email().max(200) });
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, 4 * 1024);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json(
      { error: tooLarge ? "Request body is too large." : "Enter a valid email address." },
      { status: tooLarge ? 413 : 400 }
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  const email = parsed.data.email.toLowerCase();
  const schoolId = parsed.data.schoolId;
  const throttle = await checkAuthThrottle(request, `password-reset:${schoolId}:${email}`, 3);
  if (!throttle.allowed) return NextResponse.json({ error: "Too many reset requests. Please try again in 15 minutes." }, { status: 429 });

  if (!emailDeliveryConfigured()) return NextResponse.json({ error: "Account recovery email is not configured yet. Please contact the portal administrator." }, { status: 503 });

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const recovery = await issuePublicPasswordRecoveryToken({
    schoolId,
    email,
    tokenHash,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000)
  });
  if (recovery) {
    const resetUrl = portalAppUrl("/reset-password");
    resetUrl.searchParams.set("token", token);
    const link = resetUrl.toString();
    try {
      await sendPortalEmail({ to: email, subject: "Reset your Student Grade Portal password", text: `A password reset was requested for your Student Grade Portal account.\n\nUse this link within 30 minutes to choose a new password:\n${link}\n\nIf you did not request this, you can ignore this email.` });
    } catch {
      await removePublicPasswordRecoveryToken({
        schoolId,
        email,
        userId: recovery.userId,
        tokenHash
      });
      console.error("SECURITY_EVENT SAGA_PASSWORD_RECOVERY_MAIL_FAILED");
      return NextResponse.json({ error: "We could not send the recovery email. Please try again later or contact the portal administrator." }, { status: 503 });
    }
  }
  return NextResponse.json({ ok: true, message: "If an account exists for that email, a password reset link has been sent." });
}
