import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createSession } from "@/lib/auth";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";
import { consumeEmailChallenge, emailVerificationFields, issueEmailChallenge } from "@/lib/email-verification";
import { hashClassJoinCode, normalizeClassJoinCode } from "@/lib/class-invite-code";
import { classEnrollmentError, enrollVerifiedStudent } from "@/lib/class-enrollment";
import { syncGoogleChatEnrollment } from "@/lib/google-chat";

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

async function findActiveInvitation(invitationHash: string) {
  return prisma.subject.findFirst({
    where: {
      joinCodeHash: invitationHash,
      joinCodeExpiresAt: { gt: new Date() },
      gradeStatus: "DRAFT"
    },
    select: {
      id: true,
      code: true,
      title: true,
      schoolId: true,
      school: {
        select: {
          id: true,
          name: true,
          isActive: true,
          subscriptionStatus: true,
          subscriptionExpiresAt: true
        }
      }
    }
  });
}

export async function POST(request: Request) {
  const parsed = joinSchema.safeParse(await request.json().catch(() => null));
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

  const subject = await findActiveInvitation(invitationHash);
  if (!subject || !subject.school.isActive ||
      subject.school.subscriptionStatus !== "ACTIVE" ||
      (subject.school.subscriptionExpiresAt && subject.school.subscriptionExpiresAt <= new Date())) {
    return responseError("This invitation is invalid, expired, or no longer accepting students. Ask your teacher for a new code.", 404);
  }

  const user = await prisma.user.findUnique({
    where: { schoolId_email: { schoolId: subject.schoolId, email: normalizedEmail } },
    select: {
      id: true,
      schoolId: true,
      role: true,
      fullName: true,
      studentNumber: true,
      email: true,
      passwordHash: true,
      emailVerifiedAt: true,
      emailIdentityChangedAt: true
    }
  });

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

  if (user.role !== "STUDENT") {
    return responseError("This email cannot be used as a student account for this school. Contact your school administrator.", 409);
  }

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
      const challengeId = await issueEmailChallenge(binding, normalizedEmail);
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

  const verified = await prisma.$transaction(async tx => {
    const currentUser = await tx.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        schoolId: true,
        role: true,
        fullName: true,
        studentNumber: true,
        email: true,
        passwordHash: true,
        emailVerifiedAt: true,
        emailIdentityChangedAt: true
      }
    });
    if (!currentUser || currentUser.role !== "STUDENT" ||
        currentUser.schoolId !== subject.schoolId ||
        currentUser.email.toLowerCase() !== normalizedEmail ||
        currentUser.passwordHash !== user.passwordHash ||
        currentUser.emailIdentityChangedAt?.toISOString() !== user.emailIdentityChangedAt?.toISOString()) {
      return null;
    }
    if (!(await consumeEmailChallenge(tx, binding, parsed.data.challengeId!, parsed.data.code!))) {
      return null;
    }
    const updated = await tx.user.updateMany({
      where: {
        id: user.id,
        schoolId: subject.schoolId,
        role: "STUDENT",
        email: normalizedEmail,
        passwordHash: user.passwordHash,
        emailIdentityChangedAt: user.emailIdentityChangedAt
      },
      data: { emailVerifiedAt: new Date() }
    });
    if (updated.count !== 1) return null;
    return tx.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        schoolId: true,
        role: true,
        fullName: true,
        studentNumber: true,
        email: true,
        emailVerifiedAt: true,
        emailIdentityChangedAt: true
      }
    });
  });

  if (!verified || !verified.emailVerifiedAt) {
    return responseError("The verification code is invalid, expired, or already used. Request a new code and try again.", 400);
  }

  const stillActive = await findActiveInvitation(invitationHash);
  if (!stillActive || stillActive.id !== subject.id || stillActive.schoolId !== verified.schoolId ||
      !stillActive.school.isActive || stillActive.school.subscriptionStatus !== "ACTIVE" ||
      (stillActive.school.subscriptionExpiresAt && stillActive.school.subscriptionExpiresAt <= new Date())) {
    return responseError("The invitation is no longer available. Ask your teacher for a new code.", 409);
  }

  try {
    const enrollment = await enrollVerifiedStudent(stillActive.id, verified.schoolId, verified, verified.id, invitationHash);
    try {
      await syncGoogleChatEnrollment(enrollment.enrollmentId, verified.schoolId);
    } catch {
      // Google Chat is optional; the SAGA enrollment must still succeed.
    }
    await clearAuthThrottle(identityThrottle.key);
    await createSession(verified, false);
    return NextResponse.json({
      ok: true,
      class: { code: stillActive.code, title: stillActive.title },
      created: enrollment.created,
      linked: enrollment.linked
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const failure = classEnrollmentError(error);
    return responseError(failure.error, failure.status);
  }
}
