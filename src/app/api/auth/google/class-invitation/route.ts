import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { hashClassJoinCode, normalizeClassJoinCode } from "@/lib/class-invite-code";
import { createGoogleSignInOAuthUrl, CURRENT_TERMS_VERSION, GoogleSignInError } from "@/lib/google-auth";

export const runtime = "nodejs";

function redirectError(url: URL, code: string) {
  return NextResponse.redirect(new URL(`/login?googleError=${encodeURIComponent(code)}`, url.origin), {
    headers: { "Cache-Control": "no-store" }
  });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code") || "";
  const studentNumber = (url.searchParams.get("studentNumber") || "").trim().toUpperCase();
  if (url.searchParams.get("privacyAcknowledged") !== "1" ||
      url.searchParams.get("termsAcknowledged") !== "1") {
    return redirectError(url, "terms-acknowledgement-required");
  }
  const normalizedCode = normalizeClassJoinCode(code);
  if (!normalizedCode || !studentNumber || studentNumber.length > 40) {
    return redirectError(url, "class-invitation-invalid");
  }

  const inviteHash = hashClassJoinCode(normalizedCode);
  const [networkThrottle, identityThrottle] = await Promise.all([
    checkAuthThrottle(request, "google-class-invitation:network", 20, 60_000),
    checkAuthThrottle(request, "google-class-invitation:" + inviteHash + ":" + studentNumber, 6, 60 * 60_000, "identity")
  ]);
  if (!networkThrottle.allowed || !identityThrottle.allowed) return redirectError(url, "throttled");

  const now = new Date();
  const subject = await prisma.subject.findFirst({
    where: {
      joinCodeHash: inviteHash,
      joinCodeExpiresAt: { gt: now },
      gradeStatus: "DRAFT"
    },
    select: {
      id: true,
      schoolId: true,
      school: {
        select: {
          isActive: true,
          subscriptionStatus: true,
          subscriptionExpiresAt: true
        }
      }
    }
  });
  if (!subject || !subject.school.isActive ||
      subject.school.subscriptionStatus !== "ACTIVE" ||
      (subject.school.subscriptionExpiresAt && subject.school.subscriptionExpiresAt <= now)) {
    return redirectError(url, "class-invitation-invalid");
  }

  const removed = await prisma.studentSchoolRemoval.findFirst({
    where: { schoolId: subject.schoolId, studentNumber, restoredAt: null },
    select: { id: true }
  });
  if (removed) return redirectError(url, "student-removed");

  const [directoryProfile, existingAccount] = await Promise.all([
    prisma.studentDirectory.findUnique({
      where: { schoolId_studentNumber: { schoolId: subject.schoolId, studentNumber } },
      select: { email: true }
    }),
    prisma.user.findFirst({
      where: {
        schoolId: subject.schoolId,
        studentNumber: { equals: studentNumber, mode: "insensitive" }
      },
      select: { role: true, disabledAt: true, email: true, emailVerifiedAt: true }
    })
  ]);
  if (existingAccount && existingAccount.role !== "STUDENT") {
    return redirectError(url, "student-account-conflict");
  }
  if (existingAccount?.disabledAt) return redirectError(url, "account-disabled");
  if (directoryProfile && existingAccount &&
      directoryProfile.email.trim().toLowerCase() !== existingAccount.email.trim().toLowerCase()) {
    return redirectError(url, "student-account-conflict");
  }

  // A student who is not yet approved in the directory must use the existing
  // registration/directory-request path, not a new Google-only account path.
  if (!directoryProfile && !existingAccount) {
    const fallback = new URL("/register", url.origin);
    fallback.searchParams.set("classInvite", normalizedCode);
    fallback.searchParams.set("schoolId", subject.schoolId);
    fallback.searchParams.set("studentNumber", studentNumber);
    return NextResponse.redirect(fallback, { headers: { "Cache-Control": "no-store" } });
  }
  if (!directoryProfile && existingAccount && !existingAccount.emailVerifiedAt) {
    return redirectError(url, "email-not-verified");
  }

  try {
    return NextResponse.redirect(await createGoogleSignInOAuthUrl(subject.schoolId, {
      inviteHash,
      studentNumber,
      termsVersion: CURRENT_TERMS_VERSION
    }), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    const reason = cause instanceof GoogleSignInError ? cause.code : "not-configured";
    return redirectError(url, reason);
  }
}
