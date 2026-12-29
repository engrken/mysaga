import { NextResponse } from "next/server";
import { z } from "zod";
import { findPublicClassInvitation, withPublicGoogleClassInvitationRosterContextTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { hashClassJoinCode, normalizeClassJoinCode } from "@/lib/class-invite-code";
import { createGoogleSignInOAuthUrl, CURRENT_TERMS_VERSION, GoogleSignInError } from "@/lib/google-auth";

export const runtime = "nodejs";

const inputSchema = z.object({
  code: z.string().trim().min(12).max(32),
  studentNumber: z.string().trim().min(1).max(40),
  privacyAcknowledged: z.literal(true),
  termsAcknowledged: z.literal(true)
});

function responseError(message: string, code: string, status: number) {
  return NextResponse.json({ error: message, code }, {
    status,
    headers: { "Cache-Control": "private, no-store" }
  });
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 4096);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return responseError(tooLarge ? "The invitation request is too large." : "Enter your invitation code and Student ID, then acknowledge the Privacy Notice and Terms.", tooLarge ? "request-too-large" : "class-invitation-invalid", tooLarge ? 413 : 400);
  }
  const parsed = inputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return responseError("Enter your invitation code and Student ID, then acknowledge the Privacy Notice and Terms.", "class-invitation-invalid", 400);
  }
  const normalizedCode = normalizeClassJoinCode(parsed.data.code);
  const studentNumber = parsed.data.studentNumber.trim().toUpperCase();
  if (!normalizedCode || !studentNumber) {
    return responseError("Enter a valid class invitation code and Student ID.", "class-invitation-invalid", 400);
  }

  const inviteHash = hashClassJoinCode(normalizedCode);
  const [networkThrottle, identityThrottle] = await Promise.all([
    checkAuthThrottle(request, "google-class-invitation:network", 20, 60_000),
    checkAuthThrottle(request, "google-class-invitation:" + inviteHash + ":" + studentNumber, 6, 60 * 60_000, "identity")
  ]);
  if (!networkThrottle.allowed || !identityThrottle.allowed) {
    return responseError("Too many class invitation attempts. Please try again later.", "throttled", 429);
  }

  const invitation = await findPublicClassInvitation(inviteHash);
  if (!invitation || !invitation.school.isActive || invitation.school.subscriptionStatus !== "ACTIVE" ||
      (invitation.school.subscriptionExpiresAt && invitation.school.subscriptionExpiresAt <= new Date())) {
    return responseError("This class invitation is invalid, expired, or no longer accepting students.", "class-invitation-invalid", 404);
  }

  const identity = await withPublicGoogleClassInvitationRosterContextTransaction({
    invitationHash: inviteHash,
    schoolId: invitation.schoolId,
    studentNumber
  }, async tx => {
    const now = new Date();
    const subject = await tx.subject.findFirst({
      where: {
        joinCodeHash: inviteHash,
        schoolId: invitation.schoolId,
        joinCodeExpiresAt: { gt: now },
        gradeStatus: "DRAFT"
      },
      select: {
        id: true,
        schoolId: true,
        school: { select: { isActive: true, subscriptionStatus: true, subscriptionExpiresAt: true } }
      }
    });
    if (!subject || !subject.school.isActive || subject.school.subscriptionStatus !== "ACTIVE" ||
        (subject.school.subscriptionExpiresAt && subject.school.subscriptionExpiresAt <= now)) {
      return { kind: "invalid-invite" as const };
    }

    const removed = await tx.studentSchoolRemoval.findFirst({
      where: { schoolId: subject.schoolId, studentNumber, restoredAt: null },
      select: { id: true }
    });
    if (removed) return { kind: "student-removed" as const };

    const [directoryProfile, existingAccount] = await Promise.all([
      tx.studentDirectory.findUnique({
        where: { schoolId_studentNumber: { schoolId: subject.schoolId, studentNumber } },
        select: { email: true }
      }),
      tx.user.findFirst({
        where: { schoolId: subject.schoolId, studentNumber: { equals: studentNumber, mode: "insensitive" } },
        select: { role: true, disabledAt: true, email: true, emailVerifiedAt: true }
      })
    ]);

    return { kind: "ready" as const, subject, directoryProfile, existingAccount };
  });

  if (identity.kind === "invalid-invite") {
    return responseError("This class invitation is invalid, expired, or no longer accepting students.", "class-invitation-invalid", 404);
  }
  if (identity.kind === "student-removed") {
    return responseError("This student record was removed from the active school roster.", "student-removed", 409);
  }
  const { subject, directoryProfile, existingAccount } = identity;
  if (existingAccount && existingAccount.role !== "STUDENT") {
    return responseError("This Student ID is not registered as a student account.", "student-account-conflict", 409);
  }
  if (existingAccount?.disabledAt) {
    return responseError("This student account is disabled.", "account-disabled", 403);
  }
  if (directoryProfile && existingAccount &&
      directoryProfile.email.trim().toLowerCase() !== existingAccount.email.trim().toLowerCase()) {
    return responseError("The Student Directory email and SAGA account email do not match.", "student-account-conflict", 409);
  }

  // New students without an approved directory record stay on the existing
  // school-approval + email/password registration path.
  if (!directoryProfile && !existingAccount) {
    const fallback = new URL("/register", new URL(request.url).origin);
    fallback.searchParams.set("classInvite", normalizedCode);
    fallback.searchParams.set("schoolId", subject.schoolId);
    fallback.searchParams.set("studentNumber", studentNumber);
    return NextResponse.json({ registrationUrl: fallback.pathname + fallback.search }, {
      headers: { "Cache-Control": "private, no-store" }
    });
  }
  if (!directoryProfile && existingAccount && !existingAccount.emailVerifiedAt) {
    return responseError("Verify your existing SAGA account email first, or use the email verification fallback.", "email-not-verified", 403);
  }

  try {
    const authorizationUrl = await createGoogleSignInOAuthUrl(subject.schoolId, {
      inviteHash,
      studentNumber,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyAcknowledged: true,
      termsAcknowledged: true
    });
    return NextResponse.json({ authorizationUrl }, {
      headers: { "Cache-Control": "private, no-store" }
    });
  } catch (cause) {
    const code = cause instanceof GoogleSignInError ? cause.code : "not-configured";
    return responseError("Google sign-in could not be started. Use the email verification fallback or try again.", code, 503);
  }
}
