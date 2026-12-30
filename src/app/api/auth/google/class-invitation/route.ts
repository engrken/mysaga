import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { hashClassJoinCode, normalizeClassJoinCode } from "@/lib/class-invite-code";
import { createGoogleSignInOAuthUrl, CURRENT_TERMS_VERSION, GoogleSignInError } from "@/lib/google-auth";
import { InvalidRequestBodyError, readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";

export const runtime = "nodejs";

const GOOGLE_CLASS_INVITATION_BODY_LIMIT = 4 * 1024;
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
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, GOOGLE_CLASS_INVITATION_BODY_LIMIT);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    if (!tooLarge && !(cause instanceof InvalidRequestBodyError)) throw cause;
    return responseError(
      tooLarge ? "The class invitation request is too large." : "Enter your invitation code and Student ID, then acknowledge the Privacy Notice and Terms.",
      tooLarge ? "request-too-large" : "class-invitation-invalid",
      tooLarge ? 413 : 400
    );
  }
  const parsed = inputSchema.safeParse(body);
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

  const now = new Date();
  const subject = await prisma.subject.findFirst({
    where: { joinCodeHash: inviteHash, joinCodeExpiresAt: { gt: now }, gradeStatus: "DRAFT" },
    select: {
      id: true,
      schoolId: true,
      school: { select: { isActive: true, subscriptionStatus: true, subscriptionExpiresAt: true } }
    }
  });
  if (!subject || !subject.school.isActive || subject.school.subscriptionStatus !== "ACTIVE" ||
      (subject.school.subscriptionExpiresAt && subject.school.subscriptionExpiresAt <= now)) {
    return responseError("This class invitation is invalid, expired, or no longer accepting students.", "class-invitation-invalid", 404);
  }

  const removed = await prisma.studentSchoolRemoval.findFirst({
    where: { schoolId: subject.schoolId, studentNumber, restoredAt: null },
    select: { id: true }
  });
  if (removed) {
    return responseError("This student record was removed from the active school roster.", "student-removed", 409);
  }

  const [directoryProfile, existingAccount] = await Promise.all([
    prisma.studentDirectory.findUnique({
      where: { schoolId_studentNumber: { schoolId: subject.schoolId, studentNumber } },
      select: { email: true }
    }),
    prisma.user.findFirst({
      where: { schoolId: subject.schoolId, studentNumber: { equals: studentNumber, mode: "insensitive" } },
      select: { role: true, disabledAt: true, email: true, emailVerifiedAt: true }
    })
  ]);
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
