import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { emailDeliveryConfigured, sendPortalEmail } from "@/lib/mailer";
import {
  SchoolPrincipalContextError,
  withSchoolAdminAuthorityTransaction,
  type SchoolAdminAuthorityPrincipal,
} from "@/lib/tenant-context";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { portalAppUrl } from "@/lib/portal-links";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";

type Context = { params: Promise<{ schoolId: string }> };
const MAX_REQUEST_BYTES = 2048;
type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;

function authorityFor(manager: SchoolAdminSession): SchoolAdminAuthorityPrincipal {
  if (manager.role !== "TEACHER" || !Number.isSafeInteger(manager.sessionVersion) || manager.sessionVersion < 0) {
    throw new SchoolPrincipalContextError();
  }
  return {
    id: manager.id,
    schoolId: manager.schoolId,
    role: "TEACHER",
    sessionVersion: manager.sessionVersion,
    isDemo: manager.isDemo,
    email: manager.email,
    isTenantManager: manager.isTenantManager,
    configuredTenantManagerEmail: configuredTenantManagerEmail(),
  };
}

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

const schema = z.object({
  studentNumber: z.string().trim().min(1).max(40),
  updatedAt: z.iso.datetime(),
  currentPassword: z.string().min(1).max(100),
  confirmedSchoolRecord: z.literal(true)
});

export async function POST(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) {
    return reply({ error: "Cross-origin student account provisioning is not allowed." }, 403);
  }
  const { schoolId } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return reply({ error: "School administrator access is required." }, 403);

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return reply({ error: tooLarge ? "Request body is too large." : "Invalid request body." }, tooLarge ? 413 : 400);
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return reply({ error: "Confirm the student record and enter your current password." }, 400);
  if (!emailDeliveryConfigured()) {
    return NextResponse.json({ error: "Student activation email is not configured. Contact the portal administrator." }, { status: 503 });
  }

  const throttle = await checkAuthThrottle(request, "tenant-student-provision:" + manager.id, 5, undefined, "identity");
  if (!throttle.allowed) return NextResponse.json({ error: "Too many password attempts. Try again in 15 minutes." }, { status: 429 });

  const principal = authorityFor(manager);
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const now = new Date();
  const temporaryPassword = randomBytes(48).toString("base64url");
  const temporaryPasswordHash = await bcrypt.hash(temporaryPassword, 12);

  try {
    const outcome = await withSchoolAdminAuthorityTransaction(principal, schoolId, async tx => {
      const credentials = await tx.user.findFirst({
        where: {
          id: manager.id,
          schoolId: manager.schoolId,
          role: "TEACHER",
          disabledAt: null,
          emailVerifiedAt: { not: null },
          sessionVersion: manager.sessionVersion,
        },
        select: { passwordHash: true },
      });
      if (!credentials || !(await bcrypt.compare(parsed.data.currentPassword, credentials.passwordHash))) {
        return { passwordValid: false as const };
      }

      const result = await (async () => {
      const school = await tx.school.findFirst({
        where: {
          id: schoolId,
          isActive: true,
          subscriptionStatus: "ACTIVE",
          OR: [{ subscriptionExpiresAt: null }, { subscriptionExpiresAt: { gt: now } }],
          users: { some: { role: "TEACHER" } }
        },
        select: { id: true, name: true }
      });
      if (!school) throw new Error("SCHOOL_NOT_READY");

      const removed = await tx.studentSchoolRemoval.findFirst({
        where: { schoolId, studentNumber: parsed.data.studentNumber.trim().toUpperCase(), restoredAt: null },
        select: { id: true }
      });
      if (removed) throw new Error("STUDENT_REMOVED");

      const [directory] = await tx.$queryRaw<{
        studentNumber: string; fullName: string; email: string;
        courseProgram: string; yearLevel: string; section: string | null; updatedAt: Date;
      }[]>`
        SELECT "studentNumber", "fullName", "email", "courseProgram", "yearLevel", "section", "updatedAt"
        FROM "StudentDirectory"
        WHERE "schoolId" = ${schoolId} AND "studentNumber" = ${parsed.data.studentNumber}
        FOR UPDATE
      `;
      if (!directory) throw new Error("STUDENT_DIRECTORY_NOT_FOUND");
      if (directory.updatedAt.getTime() !== new Date(parsed.data.updatedAt).getTime()) {
        throw new Error("DIRECTORY_CHANGED");
      }

      const existing = await tx.user.findFirst({
        where: { schoolId, role: "STUDENT", studentNumber: directory.studentNumber },
        select: {
          id: true, email: true, emailVerifiedAt: true, emailIdentityChangedAt: true,
          privacyNoticeAcceptedAt: true, termsAcceptedAt: true, termsOfServiceVersion: true
        }
      });

      let userId: string;
      let resentActivation = false;
      const normalizedEmail = directory.email.trim().toLowerCase();
      if (existing) {
        const pendingActivation = existing.emailVerifiedAt === null
          && existing.emailIdentityChangedAt !== null
          && existing.privacyNoticeAcceptedAt === null
          && existing.termsAcceptedAt === null
          && existing.termsOfServiceVersion === "PENDING_STUDENT_ACTIVATION";
        if (!pendingActivation) throw new Error("ACCOUNT_ALREADY_EXISTS");
        if (existing.email.toLowerCase() !== normalizedEmail) throw new Error("DIRECTORY_EMAIL_CHANGED");

        const updated = await tx.user.updateMany({
          where: {
            id: existing.id, schoolId, role: "STUDENT", emailVerifiedAt: null,
            emailIdentityChangedAt: existing.emailIdentityChangedAt,
            privacyNoticeAcceptedAt: null, termsAcceptedAt: null
          },
          data: {
            fullName: directory.fullName,
            courseProgram: directory.courseProgram,
            yearLevel: directory.yearLevel,
            section: directory.section ?? "A",
            emailIdentityChangedAt: now
          }
        });
        if (updated.count !== 1) throw new Error("ACCOUNT_CHANGED");
        userId = existing.id;
        resentActivation = true;
      } else {
        const emailOwner = await tx.user.findFirst({
          where: { schoolId, email: { equals: normalizedEmail, mode: "insensitive" } },
          select: { id: true }
        });
        if (emailOwner) throw new Error("EMAIL_IN_USE");

        const account = await tx.user.create({
          data: {
            schoolId,
            fullName: directory.fullName,
            email: normalizedEmail,
            passwordHash: temporaryPasswordHash,
            emailVerifiedAt: null,
            emailIdentityChangedAt: now,
            role: "STUDENT",
            studentNumber: directory.studentNumber,
            courseProgram: directory.courseProgram,
            yearLevel: directory.yearLevel,
            section: directory.section ?? "A",
            privacyNoticeAcceptedAt: null,
            termsAcceptedAt: null,
            termsOfServiceVersion: "PENDING_STUDENT_ACTIVATION"
          },
          select: { id: true }
        });
        userId = account.id;
      }

      await tx.passwordResetToken.deleteMany({ where: { userId } });
      await tx.passwordResetToken.create({
        data: { userId, tokenHash, expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000) }
      });
      const linked = await tx.$executeRaw`
        UPDATE "Enrollment" e
        SET "studentUserId" = ${userId}
        FROM "Subject" s
        WHERE e."subjectId" = s."id"
          AND s."schoolId" = ${schoolId}
          AND e."studentUserId" IS NULL
          AND upper(btrim(e."studentNumber")) = upper(btrim(${directory.studentNumber}))
      `;
      await tx.auditEvent.create({
        data: {
          actorId: manager.id,
          action: resentActivation
            ? "resent student portal account activation link"
            : "created student portal account and issued activation link",
          entity: "user",
          entityId: userId
        }
      });
      return {
        userId,
        email: normalizedEmail,
        fullName: directory.fullName,
        schoolName: school.name,
        linkedEnrollments: linked,
        resentActivation
      };
      })();
      return { passwordValid: true as const, result };
    });

    if (!outcome.passwordValid) {
      return reply({ error: "Your current password is incorrect or your administrator session is no longer current." }, 401);
    }
    const result = outcome.result;
    try { await clearAuthThrottle(throttle.key); } catch { /* best-effort throttle cleanup */ }

    const activationUrl = portalAppUrl("/reset-password");
    activationUrl.searchParams.set("mode", "activate");
    activationUrl.searchParams.set("token", token);
    activationUrl.searchParams.set("schoolId", schoolId);
    try {
      await sendPortalEmail({
        to: result.email,
        subject: "Activate your SAGA student portal account",
        text: "Hello " + result.fullName + ",\n\n"
          + "Your " + result.schoolName + " administrator has prepared your SAGA student portal account. "
          + "Open this secure link within 24 hours to verify this email address, choose your own password, "
          + "and acknowledge the Privacy Notice and Terms of Service:\n\n"
          + activationUrl.toString() + "\n\n"
          + "The link can only be used once. No password has been assigned or shared by your school. "
          + "If you were not expecting this message, contact your school administrator."
      });
    } catch {
      try {
        await withSchoolAdminAuthorityTransaction(principal, schoolId, async tx => {
          await tx.passwordResetToken.deleteMany({ where: { userId: result.userId, tokenHash } });
          await tx.auditEvent.create({
            data: {
              actorId: manager.id,
              action: "student portal account activation email delivery failed",
              entity: "user",
              entityId: result.userId,
            },
          });
        });
      } catch {
        // If the administrator session was revoked during delivery, leave the
        // one-use random token to expire rather than escaping the principal boundary.
        console.error("SECURITY_EVENT SAGA_STUDENT_ACTIVATION_EMAIL_CLEANUP_DEFERRED");
      }
      console.error("SECURITY_EVENT SAGA_STUDENT_ACTIVATION_EMAIL_FAILED");
      return NextResponse.json({
        error: "The account is prepared, but the activation email could not be delivered. Check the student's email address, then use Resend activation.",
        accountPending: true
      }, { status: 503 });
    }

    return reply({
      ok: true,
      email: result.email,
      resentActivation: result.resentActivation,
      linkedEnrollments: result.linkedEnrollments,
    });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_READY") {
      return reply({ error: "This school is inactive, expired, or not ready to accept student accounts." }, 403);
    }
    if (error instanceof Error && error.message === "STUDENT_REMOVED") return reply({ error: "This student record was removed from the active school roster. Restore it before creating or resending a portal account." }, 409);
    if (error instanceof Error && error.message === "STUDENT_DIRECTORY_NOT_FOUND") {
      return reply({ error: "Register this class-roster entry in the Student Directory before creating its portal account." }, 404);
    }
    if (error instanceof Error && error.message === "DIRECTORY_CHANGED") {
      return reply({ error: "The Student Directory record changed. Refresh the roster and try again." }, 409);
    }
    if (error instanceof Error && error.message === "DIRECTORY_EMAIL_CHANGED") {
      return reply({ error: "The email in the Student Directory no longer matches this pending account. Update the directory record before resending activation." }, 409);
    }
    if (error instanceof Error && error.message === "ACCOUNT_CHANGED") {
      return reply({ error: "The pending account changed. Refresh the roster and try again." }, 409);
    }
    if (error instanceof Error && error.message === "ACCOUNT_ALREADY_EXISTS") {
      return reply({ error: "This student already has a portal account. Use the existing verification or password-recovery workflow." }, 409);
    }
    if (error instanceof Error && error.message === "EMAIL_IN_USE") {
      return reply({ error: "This email address is already assigned to another account in this school." }, 409);
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return reply({ error: "A portal account already uses this student number or email address." }, 409);
    }
    throw error;
  }
}
