import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { createSession, tenantManagerIdentity } from "@/lib/auth";
import { findPublicLoginCandidate, withPublicLoginSchoolContextTransaction } from "@/lib/tenant-context";
import { consumeEmailChallenge, emailChallengeBindingHash, emailVerificationFields, issueEmailChallenge } from "@/lib/email-verification";
import { withPublicEmailChallengeContextInTransaction } from "@/lib/tenant-context";
import { checkAuthThrottle, clearAuthThrottle, getAuthThrottleState } from "@/lib/rate-limit";
import { resolveLoginIdentifier } from "@/lib/account-identifiers";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";

const schema = z.object({
  schoolId: z.string().trim().min(1).max(255),
  loginType: z.enum(["EMAIL", "STUDENT_ID"]).default("EMAIL"),
  identifier: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().max(200).optional(), // legacy email sign-in payload
  password: z.string().min(1).max(100),
  ...emailVerificationFields
});
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, 16 * 1024);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json(
      { error: tooLarge ? "Request body is too large." : "Select a school and enter your sign-in details." },
      { status: tooLarge ? 413 : 400 }
    );
  }
  const input = schema.safeParse(body);
  if (!input.success) return NextResponse.json({ error: "Select a school and enter your sign-in details." }, { status: 400 });
  const identity = resolveLoginIdentifier(input.data.loginType, input.data.identifier ?? input.data.email ?? "");
  if (!identity) return NextResponse.json({
    error: input.data.loginType === "STUDENT_ID" ? "Enter a valid Student ID." : "Enter a valid email address."
  }, { status: 400 });
  const throttle = await checkAuthThrottle(request, `login:${input.data.schoolId}:${identity.type}:${identity.value}`, 8);
  if (!throttle.allowed) {
    console.warn("SECURITY_EVENT SAGA_LOGIN_THROTTLED");
    return NextResponse.json({ error: "Too many sign-in attempts. Try again in 15 minutes." }, { status: 429 });
  }
  const user = await findPublicLoginCandidate(input.data.schoolId, identity);
  // Student IDs may only authenticate student accounts. The same number in
  // another school must never resolve a user in this tenant.
  if (!user || (identity.type === "STUDENT_ID" && user.role !== "STUDENT") ||
      !(await bcrypt.compare(input.data.password, user.passwordHash))) {
    if (user && (identity.type !== "STUDENT_ID" || user.role === "STUDENT")) {
      const failureThrottle = await checkAuthThrottle(
        request,
        `login-fail:${user.schoolId}:${user.id}`,
        10,
        undefined,
        "identity"
      );
      if (!failureThrottle.allowed) console.warn("SECURITY_EVENT SAGA_LOGIN_RISK_STEP_UP");
    }
    return NextResponse.json({ error: "Invalid sign-in credentials." }, { status: 401 });
  }
  if (user.disabledAt) return NextResponse.json({ error: "This student account has been removed from the active school roster. Contact your school administrator." }, { status: 403 });
  if (!user.school.isActive || user.school.subscriptionStatus !== "ACTIVE" ||
      (user.school.subscriptionExpiresAt && user.school.subscriptionExpiresAt <= new Date())) {
    return NextResponse.json({ error: "This school workspace is inactive or its subscription has expired. Contact SAGA support." }, { status: 403 });
  }
  const failedLoginThrottle = await getAuthThrottleState(request, `login-fail:${user.schoolId}:${user.id}`, "identity");
  const { challengeId, code } = input.data;
  const manager = (await tenantManagerIdentity(user)) !== null;
  // A student may still have an OTP challenge open in another browser tab
  // when an administrator manually verifies the account. Manual verification
  // changes emailIdentityChangedAt, deliberately invalidating that old code.
  // A now-verified, non-manager student should be able to sign in with their
  // existing password instead of being trapped by the stale challenge ID.
  const requiresFreshEmailVerification = !user.emailVerifiedAt || manager || failedLoginThrottle.attempts >= 10;
  if (requiresFreshEmailVerification && Boolean(challengeId) !== Boolean(code)) {
    return NextResponse.json({ error: "Request a code and enter all six digits." }, { status: 400 });
  }
  if (requiresFreshEmailVerification) {
    const binding = ["sign-in", user.id, user.schoolId, user.email.toLowerCase(), user.passwordHash];
    if (user.emailIdentityChangedAt) binding.push(user.emailIdentityChangedAt.toISOString());
    if (!challengeId || !code) {
      const allowance = await checkAuthThrottle(request, `sign-in-email:${user.id}`, 4, undefined, "identity");
      if (!allowance.allowed) return NextResponse.json({ error: "Too many code requests. Try again in 15 minutes." }, { status: 429 });
      try {
        const id = await issueEmailChallenge(binding, user.email);
        return NextResponse.json({ challengeId: id }, { status: 202, headers: { "Cache-Control": "no-store" } });
      } catch {
        return NextResponse.json({ error: "Email verification is temporarily unavailable." }, { status: 503 });
      }
    }
    const challengeBindingHash = emailChallengeBindingHash(binding);
    const verified = await withPublicLoginSchoolContextTransaction(user.schoolId, async tx =>
      withPublicEmailChallengeContextInTransaction(
        tx,
        { id: challengeId, bindingHash: challengeBindingHash },
        async challengeTx => {
          if (!(await consumeEmailChallenge(challengeTx, binding, challengeId, code))) return false;
          const updated = await tx.user.updateMany({
            where: {
              id: user.id,
              schoolId: user.schoolId,
              role: user.role,
              email: user.email,
              passwordHash: user.passwordHash,
              emailIdentityChangedAt: user.emailIdentityChangedAt,
              disabledAt: null
            },
            data: { emailVerifiedAt: new Date() }
          });
          return updated.count === 1;
        }
      )
    );
    if (!verified) return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }
  await clearAuthThrottle(throttle.key);
  await clearAuthThrottle(failedLoginThrottle.key);
  await createSession(user, manager);
  return NextResponse.json({ ok: true, role: user.role });
}
