import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { createSession } from "@/lib/auth";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";
import { consumeEmailChallenge, emailChallengeBindingHash, emailVerificationFields } from "@/lib/email-verification";
import { issueClassInvitationEmailChallenge } from "@/lib/class-invitation-email-verification";
import { hashClassJoinCode, normalizeClassJoinCode } from "@/lib/class-invite-code";
import { classEnrollmentError, enrollVerifiedStudentInTransaction } from "@/lib/class-enrollment";
import { syncGoogleChatEnrollment } from "@/lib/google-chat";
import {
  findPublicClassInvitation,
  findPublicClassInvitationStudent,
  withPublicClassInvitationUserContextTransaction,
  withPublicEmailChallengeContextInTransaction
} from "@/lib/tenant-context";

const joinSchema = z.object({
  classInviteCode: z.string().trim().min(12).max(32),
  email: z.string().trim().email().max(200),
  studentNumber: z.string().trim().max(40).optional(),
  ...emailVerificationFields
});

function responseError(message: string, status: number) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { "Cache-Control": "private, no-store" }
  });
}

function challengeBinding(user: {
  id: string;
  schoolId: string;
  email: string;
  passwordHash: string;
  emailIdentityChangedAt: Date | null;
}, invitationHash: string) {
  return [
    "class-invitation-login",
    user.id,
    user.schoolId,
    user.email.toLowerCase(),
    user.passwordHash,
    user.emailIdentityChangedAt?.toISOString() || "",
    invitationHash
  ];
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 4096);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    const message = tooLarge ? "The class-joining request is too large." : "Enter a valid class invitation code and email address.";
    return responseError(message, tooLarge ? 413 : 400);
  }
  const parsed = joinSchema.safeParse(rawBody);
  if (!parsed.success) {
    return responseError("Enter a valid class invitation code and email address.", 400);
  }

  const normalizedCode = normalizeClassJoinCode(parsed.data.classInviteCode);
  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  if (!normalizedCode) return responseError("Enter a valid 12-character class invitation code.", 400);

  const invitationHash = hashClassJoinCode(normalizedCode);
  const [networkThrottle, identityThrottle] = await Promise.all([
    checkAuthThrottle(request, "class-invitation-login:network", 30, 60_000),
    checkAuthThrottle(
      request,
      "class-invitation-login:" + invitationHash + ":" + normalizedEmail,
      8,
      60 * 60_000,
      "identity"
    )
  ]);
  if (!networkThrottle.allowed || !identityThrottle.allowed) {
    return responseError("Too many class-joining attempts. Please wait and try again.", 429);
  }

  const subject = await findPublicClassInvitation(invitationHash);
  if (!subject || !subject.school.isActive ||
      subject.school.subscriptionStatus !== "ACTIVE" ||
      (subject.school.subscriptionExpiresAt && subject.school.subscriptionExpiresAt <= new Date())) {
    return responseError("This invitation is invalid, expired, or no longer accepting students. Ask your teacher for a new code.", 404);
  }

  const user = await findPublicClassInvitationStudent(subject.schoolId, normalizedEmail);
  if (!user) {
    const query = new URLSearchParams({
      classInvite: normalizedCode,
      email: normalizedEmail,
      schoolId: subject.schoolId
    });
    if (parsed.data.studentNumber?.trim()) {
      query.set("studentNumber", parsed.data.studentNumber.trim().toUpperCase());
    }
    return NextResponse.json({
      next: "register",
      registrationUrl: "/register?" + query.toString(),
      class: { code: subject.code, title: subject.title },
      school: { name: subject.school.name }
    }, { headers: { "Cache-Control": "private, no-store" } });
  }

  if (user.role !== "STUDENT" || user.disabledAt) {
    return responseError("This email cannot be used as an active student account for this school. Contact your school administrator.", 409);
  }

  const scope = {
    invitationHash,
    schoolId: subject.schoolId,
    email: normalizedEmail,
    userId: user.id
  };
  const binding = challengeBinding(user, invitationHash);
  const hasChallenge = Boolean(parsed.data.challengeId);
  const hasCode = Boolean(parsed.data.code);
  if (hasChallenge !== hasCode) {
    return responseError("Request a verification code and enter all six digits.", 400);
  }

  if (!hasChallenge || !hasCode) {
    const otpThrottle = await checkAuthThrottle(
      request,
      "class-invitation-login:otp:" + user.id,
      4,
      undefined,
      "identity"
    );
    if (!otpThrottle.allowed) {
      return responseError("Too many verification-code requests. Try again in 15 minutes.", 429);
    }
    try {
      const challengeId = await issueClassInvitationEmailChallenge(binding, normalizedEmail, scope);
      return NextResponse.json({
        challengeId,
        class: { code: subject.code, title: subject.title },
        school: { name: subject.school.name }
      }, {
        status: 202,
        headers: { "Cache-Control": "private, no-store" }
      });
    } catch {
      return responseError("SAGA could not send the verification email. Please try again later.", 503);
    }
  }

  try {
    const joined = await withPublicClassInvitationUserContextTransaction(scope, async tx => {
      const currentUser = await tx.user.findUnique({
        where: { id: user.id },
        select: {
          id: true, schoolId: true, role: true, fullName: true, studentNumber: true,
          email: true, passwordHash: true, disabledAt: true, emailVerifiedAt: true,
          emailIdentityChangedAt: true, sessionVersion: true
        }
      });
      const lockedVersion = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "User"
        WHERE "id" = ${user.id} AND "schoolId" = ${subject.schoolId}
          AND "role" = 'STUDENT' AND "sessionVersion" = ${user.sessionVersion}
        FOR SHARE
      `;
      if (lockedVersion.length !== 1) return { failure: "invalid" as const };
      if (!currentUser || currentUser.disabledAt || currentUser.role !== "STUDENT" ||
          currentUser.schoolId !== subject.schoolId ||
          currentUser.email.toLowerCase() !== normalizedEmail ||
          currentUser.passwordHash !== user.passwordHash ||
          currentUser.emailIdentityChangedAt?.toISOString() !== user.emailIdentityChangedAt?.toISOString() ||
          currentUser.sessionVersion !== user.sessionVersion) {
        return { failure: "invalid" as const };
      }

      const challengeBindingHash = emailChallengeBindingHash(binding);
      const challengeAccepted = await withPublicEmailChallengeContextInTransaction(
        tx,
        { id: parsed.data.challengeId!, bindingHash: challengeBindingHash },
        challengeTx => consumeEmailChallenge(challengeTx, binding, parsed.data.challengeId!, parsed.data.code!)
      );
      if (!challengeAccepted) return { failure: "invalid" as const };

      const now = new Date();
      const updated = await tx.user.updateMany({
        where: {
          id: user.id,
          schoolId: subject.schoolId,
          role: "STUDENT",
          email: normalizedEmail,
          passwordHash: user.passwordHash,
          disabledAt: null,
          emailIdentityChangedAt: user.emailIdentityChangedAt,
          sessionVersion: user.sessionVersion
        },
        data: { emailVerifiedAt: now }
      });
      if (updated.count !== 1) return { failure: "invalid" as const };

      const verified = await tx.user.findUnique({
        where: { id: user.id },
        select: {
          id: true, schoolId: true, role: true, fullName: true, studentNumber: true,
          email: true, emailVerifiedAt: true, emailIdentityChangedAt: true, sessionVersion: true
        }
      });
      if (!verified || !verified.emailVerifiedAt) return { failure: "invalid" as const };

      const currentSubject = await tx.subject.findFirst({
        where: {
          id: subject.id,
          schoolId: subject.schoolId,
          joinCodeHash: invitationHash,
          joinCodeExpiresAt: { gt: now },
          gradeStatus: "DRAFT"
        },
        select: {
          id: true, code: true, title: true,
          school: {
            select: {
              id: true, isActive: true, subscriptionStatus: true, subscriptionExpiresAt: true
            }
          }
        }
      });
      if (!currentSubject || !currentSubject.school.isActive ||
          currentSubject.school.subscriptionStatus !== "ACTIVE" ||
          (currentSubject.school.subscriptionExpiresAt && currentSubject.school.subscriptionExpiresAt <= now)) {
        return { failure: "closed" as const };
      }

      const enrollment = await enrollVerifiedStudentInTransaction(
        tx,
        currentSubject.id,
        subject.schoolId,
        verified,
        verified.id,
        invitationHash
      );
      return { verified, enrollment, subject: { code: currentSubject.code, title: currentSubject.title } };
    });

    if ("failure" in joined) {
      return joined.failure === "closed"
        ? responseError("The invitation is no longer available. Ask your teacher for a new code.", 409)
        : responseError("The verification code is invalid, expired, or already used. Request a new code and try again.", 400);
    }

    try {
      await syncGoogleChatEnrollment(joined.enrollment.enrollmentId, joined.verified.schoolId);
    } catch {
      // Google Chat is optional; the SAGA enrollment must still succeed.
    }
    await clearAuthThrottle(identityThrottle.key);
    await createSession(joined.verified, false);
    return NextResponse.json({
      ok: true,
      class: joined.subject,
      created: joined.enrollment.created,
      linked: joined.enrollment.linked
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const failure = classEnrollmentError(error);
    return responseError(failure.error, failure.status);
  }
}
