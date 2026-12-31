import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import {
  SchoolPrincipalContextError,
  withSchoolAdminAuthorityTransaction,
  type SchoolAdminAuthorityPrincipal,
} from "@/lib/tenant-context";
import { reconcileGoogleDrivePermissionEntitlements } from "@/lib/google-drive-permission-lifecycle";

type Context = { params: Promise<{ schoolId: string }> };
const MAX_REQUEST_BYTES = 8 * 1024;
const reasonSchema = z.enum(["WRONG_SCHOOL", "NOT_ENROLLED", "DUPLICATE", "INCORRECT_INFO", "OTHER"]);
const removeSchema = z.object({
  studentNumber: z.string().trim().min(1).max(40),
  fullName: z.string().trim().min(2).max(200),
  email: z.string().trim().email().max(200).nullable().optional(),
  accountId: z.string().min(1).max(100).nullable().optional(),
  updatedAt: z.iso.datetime().nullable().optional(),
  directoryUpdatedAt: z.iso.datetime().nullable().optional(),
  reason: reasonSchema,
  notes: z.string().trim().max(500).optional().default(""),
  currentPassword: z.string().min(1).max(100),
  confirmed: z.literal(true),
});
const restoreSchema = z.object({
  studentNumber: z.string().trim().min(1).max(40),
  updatedAt: z.iso.datetime(),
  currentPassword: z.string().min(1).max(100),
  confirmed: z.literal(true),
});

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function readBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 }> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, MAX_REQUEST_BYTES) };
  } catch (cause) {
    return { ok: false, status: cause instanceof RequestBodyTooLargeError ? 413 : 400 };
  }
}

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

async function checkPasswordThrottle(request: Request, managerId: string) {
  const throttle = await checkAuthThrottle(request, "tenant-student-removal:" + managerId, 5, undefined, "identity");
  if (!throttle.allowed) return null;
  return throttle;
}

function contextFailure(error: unknown) {
  if (error instanceof SchoolPrincipalContextError) {
    return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
  }
  return null;
}

export async function POST(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) {
    return reply({ error: "Cross-origin student archive requests are not allowed." }, 403);
  }
  const { schoolId } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return reply({ error: "School administrator access is required." }, 403);

  const body = await readBody(request);
  if (!body.ok) return reply({ error: body.status === 413 ? "Request body is too large." : "Invalid request body." }, body.status);
  const parsed = removeSchema.safeParse(body.value);
  if (!parsed.success) {
    return reply({ error: "Check the student number, removal reason, confirmation, and current password." }, 400);
  }
  if (parsed.data.reason === "OTHER" && parsed.data.notes.trim().length < 4) {
    return reply({ error: "Add a brief explanation when selecting Other reason." }, 400);
  }

  const throttle = await checkPasswordThrottle(request, manager.id);
  if (!throttle) return reply({ error: "Too many password attempts. Try again in 15 minutes." }, 429);
  const principal = authorityFor(manager);
  const studentNumber = parsed.data.studentNumber.trim().toUpperCase();
  const now = new Date();

  try {
    const result = await withSchoolAdminAuthorityTransaction(principal, schoolId, async (tx) => {
      // The authority helper holds the administrator User row with the
      // signed session generation checked. Verify the password on that same
      // transaction client before any school roster mutation.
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

      // Match public registration serialization on the directory row. Check
      // archive state only after taking this lock to reject concurrent repeats.
      const directories = await tx.$queryRaw<Array<{ fullName: string; email: string; updatedAt: Date }>>`
        SELECT "fullName", "email", "updatedAt"
        FROM "StudentDirectory"
        WHERE "schoolId" = ${schoolId}
          AND upper(btrim("studentNumber")) = ${studentNumber}
        FOR UPDATE
      `;
      const directory = directories[0] ?? null;
      const existing = await tx.studentSchoolRemoval.findUnique({
        where: { schoolId_studentNumber: { schoolId, studentNumber } },
        select: { restoredAt: true },
      });
      if (existing && !existing.restoredAt) throw new Error("ALREADY_REMOVED");

      // Re-read/lock the portal account that may have been created concurrently.
      const accounts = await tx.$queryRaw<Array<{ id: string; fullName: string; email: string; updatedAt: Date; disabledAt: Date | null; sessionVersion: number }>>`
        SELECT "id", "fullName", "email", "updatedAt", "disabledAt", "sessionVersion"
        FROM "User"
        WHERE "schoolId" = ${schoolId}
          AND "role" = 'STUDENT'
          AND upper(btrim("studentNumber")) = ${studentNumber}
        FOR UPDATE
      `;
      const account = accounts[0] ?? null;
      const classCount = await tx.enrollment.count({
        where: { studentNumber: { equals: studentNumber, mode: "insensitive" }, subject: { schoolId } },
      });
      if (!account && !directory && !classCount) throw new Error("STUDENT_NOT_FOUND");
      if (Boolean(account) !== Boolean(parsed.data.accountId) || (account && account.id !== parsed.data.accountId)) {
        throw new Error("ROSTER_CHANGED");
      }
      if (Boolean(directory) !== Boolean(parsed.data.directoryUpdatedAt) ||
          (directory && directory.updatedAt.getTime() !== new Date(parsed.data.directoryUpdatedAt!).getTime())) {
        throw new Error("ROSTER_CHANGED");
      }
      if (account && (!parsed.data.updatedAt || account.updatedAt.getTime() !== new Date(parsed.data.updatedAt).getTime())) {
        throw new Error("ROSTER_CHANGED");
      }
      if (account?.disabledAt) throw new Error("ACCOUNT_ALREADY_DISABLED");

      const fullName = account?.fullName || directory?.fullName || parsed.data.fullName;
      const email = account?.email || directory?.email || parsed.data.email || null;
      const removal = await tx.studentSchoolRemoval.upsert({
        where: { schoolId_studentNumber: { schoolId, studentNumber } },
        create: {
          schoolId, studentNumber, fullName, email, reason: parsed.data.reason,
          notes: parsed.data.notes || null, removedAt: now, removedById: manager.id,
        },
        update: {
          fullName, email, reason: parsed.data.reason, notes: parsed.data.notes || null,
          removedAt: now, removedById: manager.id, restoredAt: null, restoredById: null,
        },
        select: { id: true },
      });
      if (account) {
        const disabled = await tx.user.updateMany({
          where: {
            id: account.id, schoolId, role: "STUDENT", disabledAt: null,
            updatedAt: account.updatedAt, sessionVersion: account.sessionVersion
          },
          data: {
            disabledAt: now, emailVerifiedAt: null, emailIdentityChangedAt: now,
            passwordChangedAt: now, sessionVersion: { increment: 1 }
          },
        });
        if (disabled.count !== 1) throw new Error("ROSTER_CHANGED");
        await tx.passwordResetToken.deleteMany({ where: { userId: account.id } });
        await tx.emailChangeToken.deleteMany({ where: { userId: account.id } });
        await tx.securityOtp.deleteMany({ where: { userId: account.id } });
      }
      await tx.auditEvent.create({
        data: {
          actorId: manager.id,
          action: "manually removed student from active school roster: " + parsed.data.reason,
          entity: "student-school-removal",
          entityId: removal.id,
        },
      });
      return { passwordValid: true as const, archived: true, hadPortalAccount: Boolean(account) };
    });

    if (!result.passwordValid) {
      return reply({ error: "Your current password is incorrect or your administrator session is no longer current." }, 401);
    }
    // Throttle cleanup and external Drive reconciliation are deliberately
    // post-commit side effects; they cannot split the database archive unit.
    try { await clearAuthThrottle(throttle.key); } catch { /* best-effort throttle cleanup */ }

    let driveAccessCleanupPending = false;
    if (result.hadPortalAccount && parsed.data.accountId) {
      try {
        const cleanup = await reconcileGoogleDrivePermissionEntitlements({
          schoolId, recipientUserId: parsed.data.accountId, purpose: "CLASS_MATERIAL",
        });
        driveAccessCleanupPending = cleanup.pending > 0;
      } catch (cause) {
        console.error("Archived student Drive permission cleanup deferred:", cause);
        driveAccessCleanupPending = true;
      }
    }
    return reply({ ok: true, archived: result.archived, hadPortalAccount: result.hadPortalAccount, driveAccessCleanupPending });
  } catch (error) {
    const principalError = contextFailure(error);
    if (principalError) return principalError;
    if (error instanceof Error && error.message === "ALREADY_REMOVED") return reply({ error: "This student is already archived. Refresh the roster." }, 409);
    if (error instanceof Error && error.message === "STUDENT_NOT_FOUND") return reply({ error: "No matching student account, directory record, or class roster entry was found in this school." }, 404);
    if (error instanceof Error && error.message === "ROSTER_CHANGED") return reply({ error: "The student record changed while you were reviewing it. Refresh the roster and try again." }, 409);
    if (error instanceof Error && error.message === "ACCOUNT_ALREADY_DISABLED") return reply({ error: "This portal account is already disabled. Contact the portal administrator before changing this record." }, 409);
    throw error;
  }
}

export async function PATCH(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) {
    return reply({ error: "Cross-origin student restore requests are not allowed." }, 403);
  }
  const { schoolId } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return reply({ error: "School administrator access is required." }, 403);

  const body = await readBody(request);
  if (!body.ok) return reply({ error: body.status === 413 ? "Request body is too large." : "Invalid request body." }, body.status);
  const parsed = restoreSchema.safeParse(body.value);
  if (!parsed.success) return reply({ error: "Confirm the archived student record and enter your current password." }, 400);

  const throttle = await checkPasswordThrottle(request, manager.id);
  if (!throttle) return reply({ error: "Too many password attempts. Try again in 15 minutes." }, 429);
  const principal = authorityFor(manager);
  const studentNumber = parsed.data.studentNumber.trim().toUpperCase();
  const now = new Date();

  try {
    const result = await withSchoolAdminAuthorityTransaction(principal, schoolId, async (tx) => {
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

      const rows = await tx.$queryRaw<Array<{ id: string; removedAt: Date; restoredAt: Date | null }>>`
        SELECT "id", "removedAt", "restoredAt"
        FROM "StudentSchoolRemoval"
        WHERE "schoolId" = ${schoolId} AND "studentNumber" = ${studentNumber}
        FOR UPDATE
      `;
      const removal = rows[0];
      if (!removal || removal.restoredAt || removal.removedAt.getTime() !== new Date(parsed.data.updatedAt).getTime()) {
        throw new Error("REMOVAL_CHANGED");
      }
      const accounts = await tx.$queryRaw<Array<{ id: string; sessionVersion: number }>>`
        SELECT "id", "sessionVersion"
        FROM "User"
        WHERE "schoolId" = ${schoolId}
          AND "role" = 'STUDENT'
          AND upper(btrim("studentNumber")) = ${studentNumber}
        FOR UPDATE
      `;
      const account = accounts[0] ?? null;
      const restored = await tx.studentSchoolRemoval.updateMany({
        where: { id: removal.id, schoolId, restoredAt: null, removedAt: removal.removedAt },
        data: { restoredAt: now, restoredById: manager.id },
      });
      if (restored.count !== 1) throw new Error("REMOVAL_CHANGED");
      if (account) {
        const restoredAccount = await tx.user.updateMany({
          where: {
            id: account.id, schoolId, role: "STUDENT",
            sessionVersion: account.sessionVersion
          },
          data: {
            disabledAt: null, emailVerifiedAt: null, emailIdentityChangedAt: now,
            passwordChangedAt: now, sessionVersion: { increment: 1 }
          },
        });
        if (restoredAccount.count !== 1) throw new Error("REMOVAL_CHANGED");
        await tx.passwordResetToken.deleteMany({ where: { userId: account.id } });
        await tx.emailChangeToken.deleteMany({ where: { userId: account.id } });
        await tx.securityOtp.deleteMany({ where: { userId: account.id } });
      }
      await tx.auditEvent.create({
        data: {
          actorId: manager.id,
          action: "restored student to active school roster; email OTP required",
          entity: "student-school-removal",
          entityId: removal.id,
        },
      });
      return { passwordValid: true as const, restored: true, emailOtpRequired: Boolean(account) };
    });
    if (!result.passwordValid) {
      return reply({ error: "Your current password is incorrect or your administrator session is no longer current." }, 401);
    }
    try { await clearAuthThrottle(throttle.key); } catch { /* best-effort throttle cleanup */ }
    return reply({ ok: true, restored: result.restored, emailOtpRequired: result.emailOtpRequired });
  } catch (error) {
    const principalError = contextFailure(error);
    if (principalError) return principalError;
    if (error instanceof Error && error.message === "REMOVAL_CHANGED") {
      return reply({ error: "This archive record changed or was already restored. Refresh the roster." }, 409);
    }
    throw error;
  }
}
