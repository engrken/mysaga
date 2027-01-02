import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { emailDeliveryConfigured, sendPortalEmail } from "@/lib/mailer";
import { prisma } from "@/lib/prisma";
import { portalAppUrl } from "@/lib/portal-links";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";
import { InvalidRequestBodyError, RequestBodyTooLargeError, readJsonBodyLimited } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

type Context = { params: Promise<{ schoolId: string }> };

const PORTAL_ACCOUNT_REQUEST_BODY_LIMIT = 2_048;
const schema = z.object({
  studentNumber: z.string().trim().min(1).max(40),
  updatedAt: z.iso.datetime(),
  currentPassword: z.string().min(1).max(100),
  confirmedSchoolRecord: z.literal(true)
});

export async function POST(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, PORTAL_ACCOUNT_REQUEST_BODY_LIMIT);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json(
        { error: "Request body exceeds the 2 KiB limit." },
        { status: 413, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (error instanceof InvalidRequestBodyError) {
      return NextResponse.json(
        { error: "Confirm the student record and enter your current password." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw error;
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json(
    { error: "Confirm the student record and enter your current password." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
  if (!emailDeliveryConfigured()) {
    return NextResponse.json(
      { error: "Student activation email is not configured. Contact the portal administrator." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const throttle = await checkAuthThrottle(request, "tenant-student-provision:" + manager.id, 5, undefined, "identity");
  if (!throttle.allowed) return NextResponse.json(
    { error: "Too many password attempts. Try again in 15 minutes." },
    { status: 429, headers: { "Cache-Control": "no-store" } }
  );

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const now = new Date();
  const temporaryPassword = randomBytes(48).toString("base64url");
  const temporaryPasswordHash = await bcrypt.hash(temporaryPassword, 12);

  // Set once the password is confirmed, so later failures (inactive school,
  // duplicate account) do not count against the password-attempt throttle.
  let passwordConfirmed = false;
  const releaseThrottle = () => passwordConfirmed
    ? clearAuthThrottle(throttle.key).catch(() => undefined)
    : undefined;

  try {
    // The actor revalidation, password confirmation, student provisioning,
    // enrollment linking, password-reset token creation and audit event must
    // commit together. A normal school admin holds the principal's FOR SHARE
    // lock for the full operation, so admin revocation cannot race this write.
    const provision = async (tx: Prisma.TransactionClient) => {
      let passwordHash: string;

      if (manager.isTenantManager) {
        // Platform managers are a deliberate cross-school exception. Lock the
        // exact actor row and re-evaluate the configured/linked identity here;
        // this keeps the global path explicit instead of pretending it is a
        // school-principal capability.
        const actors = await tx.$queryRaw<Array<{
          id: string;
          email: string;
          passwordHash: string;
          tenantManagerEmail: string | null;
        }>>`
          SELECT "id", "email", "passwordHash", "tenantManagerEmail"
          FROM "User"
          WHERE "id" = ${manager.id}
            AND lower("email") = ${manager.email.trim().toLowerCase()}
            AND "role" = 'TEACHER'
            AND "disabledAt" IS NULL
            AND "emailVerifiedAt" IS NOT NULL
          FOR SHARE
        `;
        const actor = actors[0];
        const configuredEmail = configuredTenantManagerEmail();
        if (!actor || !configuredEmail) throw new Error("TENANT_MANAGER_ACCESS_REVOKED");

        let managerIdentityValid = actor.tenantManagerEmail?.trim().toLowerCase() === configuredEmail;
        if (!managerIdentityValid && actor.email.trim().toLowerCase() === configuredEmail) {
          const linkedOwner = await tx.user.findFirst({
            where: {
              id: { not: actor.id },
              tenantManagerEmail: configuredEmail
            },
            select: { id: true }
          });
          managerIdentityValid = linkedOwner === null;
        }
        if (!managerIdentityValid) throw new Error("TENANT_MANAGER_ACCESS_REVOKED");
        passwordHash = actor.passwordHash;
      } else {
        const actor = await tx.user.findFirst({
          where: {
            id: manager.id,
            schoolId,
            email: manager.email,
            role: "TEACHER",
            isSchoolAdmin: true,
            disabledAt: null,
            emailVerifiedAt: { not: null }
          },
          select: { passwordHash: true }
        });
        if (!actor) throw new Error("SCHOOL_ADMIN_ACCESS_REVOKED");
        passwordHash = actor.passwordHash;
      }

      if (!(await bcrypt.compare(parsed.data.currentPassword, passwordHash))) {
        throw new Error("INVALID_CURRENT_PASSWORD");
      }
      passwordConfirmed = true;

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
    };

    const result = manager.isTenantManager
      ? await prisma.$transaction(provision)
      : await withSchoolPrincipalContextTransaction(
          { id: manager.id, schoolId, role: "TEACHER", isDemo: manager.isDemo },
          provision
        );

    await releaseThrottle();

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
      await prisma.passwordResetToken.deleteMany({ where: { tokenHash } });
      await prisma.auditEvent.create({
        data: {
          actorId: manager.id,
          action: "student portal account activation email delivery failed",
          entity: "user",
          entityId: result.userId
        }
      }).catch(() => undefined);
      console.error("SECURITY_EVENT SAGA_STUDENT_ACTIVATION_EMAIL_FAILED");
      return NextResponse.json({
        error: "The account is prepared, but the activation email could not be delivered. Check the student's email address, then use Resend activation.",
        accountPending: true
      }, { status: 503 });
    }

    return NextResponse.json({
      ok: true,
      email: result.email,
      resentActivation: result.resentActivation,
      linkedEnrollments: result.linkedEnrollments
    }, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await releaseThrottle();
    if (error instanceof SchoolPrincipalContextError ||
        (error instanceof Error && (error.message === "SCHOOL_ADMIN_ACCESS_REVOKED" ||
          error.message === "TENANT_MANAGER_ACCESS_REVOKED"))) {
      return NextResponse.json({ error: "Your administrator access is no longer active. Sign in again and retry." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (error instanceof Error && error.message === "INVALID_CURRENT_PASSWORD") {
      return NextResponse.json({ error: "Your current password is incorrect." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_READY") {
      return NextResponse.json({ error: "This school is inactive, expired, or not ready to accept student accounts." }, { status: 403 });
    }
    if (error instanceof Error && error.message === "STUDENT_REMOVED") return NextResponse.json({ error: "This student record was removed from the active school roster. Restore it before creating or resending a portal account." }, { status: 409 });
    if (error instanceof Error && error.message === "STUDENT_DIRECTORY_NOT_FOUND") {
      return NextResponse.json({ error: "Register this class-roster entry in the Student Directory before creating its portal account." }, { status: 404 });
    }
    if (error instanceof Error && error.message === "DIRECTORY_CHANGED") {
      return NextResponse.json({ error: "The Student Directory record changed. Refresh the roster and try again." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "DIRECTORY_EMAIL_CHANGED") {
      return NextResponse.json({ error: "The email in the Student Directory no longer matches this pending account. Update the directory record before resending activation." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "ACCOUNT_CHANGED") {
      return NextResponse.json({ error: "The pending account changed. Refresh the roster and try again." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "ACCOUNT_ALREADY_EXISTS") {
      return NextResponse.json({ error: "This student already has a portal account. Use the existing verification or password-recovery workflow." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "EMAIL_IN_USE") {
      return NextResponse.json({ error: "This email address is already assigned to another account in this school." }, { status: 409 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "A portal account already uses this student number or email address." }, { status: 409 });
    }
    throw error;
  }
}
