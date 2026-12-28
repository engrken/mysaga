import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";
import {
  InvalidRequestBodyError,
  RequestBodyTooLargeError,
  readJsonBodyLimited
} from "@/lib/request-body";
import { reconcileGoogleDrivePermissionEntitlements } from "@/lib/google-drive-permission-lifecycle";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

type Context = { params: Promise<{ schoolId: string }> };
type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;

const STUDENT_REMOVAL_REQUEST_BODY_LIMIT = 8 * 1024;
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
  confirmed: z.literal(true)
});
const restoreSchema = z.object({
  studentNumber: z.string().trim().min(1).max(40),
  updatedAt: z.iso.datetime(),
  currentPassword: z.string().min(1).max(100),
  confirmed: z.literal(true)
});

type LimitedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readRemovalRequestBody(request: Request): Promise<LimitedJsonResult> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, STUDENT_REMOVAL_REQUEST_BODY_LIMIT) };
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Request body exceeds the 8 KiB limit." },
          { status: 413, headers: { "Cache-Control": "no-store" } }
        )
      };
    }
    if (error instanceof InvalidRequestBodyError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Send a valid JSON request." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        )
      };
    }
    throw error;
  }
}

/**
 * Keep the password proof and the roster mutation in one transaction.
 * Ordinary school admins use the principal context helper, which locks and
 * revalidates their User and School rows. The platform manager remains an
 * explicit cross-school exception with its own locked identity check.
 */
async function withConfirmedAdminTransaction<TResult>(
  manager: SchoolAdminSession,
  schoolId: string,
  currentPassword: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const verifyAndRun = async (transaction: Prisma.TransactionClient, passwordHash: string) => {
    if (!(await bcrypt.compare(currentPassword, passwordHash))) {
      throw new Error("INVALID_CURRENT_PASSWORD");
    }
    return operation(transaction);
  };

  if (manager.isTenantManager) {
    return prisma.$transaction(async transaction => {
      const actors = await transaction.$queryRaw<Array<{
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
        const linkedOwner = await transaction.user.findFirst({
          where: {
            id: { not: actor.id },
            tenantManagerEmail: configuredEmail
          },
          select: { id: true }
        });
        managerIdentityValid = linkedOwner === null;
      }
      if (!managerIdentityValid) throw new Error("TENANT_MANAGER_ACCESS_REVOKED");

      return verifyAndRun(transaction, actor.passwordHash);
    });
  }

  return withSchoolPrincipalContextTransaction({
    id: manager.id,
    schoolId,
    role: "TEACHER",
    isDemo: manager.isDemo
  }, async transaction => {
    const actor = await transaction.user.findFirst({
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

    return verifyAndRun(transaction, actor.passwordHash);
  });
}

function adminAuthorizationFailure(error: unknown): NextResponse | null {
  if (error instanceof SchoolPrincipalContextError ||
      (error instanceof Error && (
        error.message === "SCHOOL_ADMIN_ACCESS_REVOKED" ||
        error.message === "TENANT_MANAGER_ACCESS_REVOKED"
      ))) {
    return NextResponse.json(
      { error: "School administrator access is no longer valid. Refresh the page and sign in again." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "INVALID_CURRENT_PASSWORD") {
    return NextResponse.json(
      { error: "Your current password is incorrect." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}

async function checkRemovalPasswordThrottle(request: Request, managerId: string) {
  const throttle = await checkAuthThrottle(
    request,
    "tenant-student-removal:" + managerId,
    5,
    undefined,
    "identity"
  );
  if (!throttle.allowed) {
    return {
      key: throttle.key,
      response: NextResponse.json(
        { error: "Too many password attempts. Try again in 15 minutes." },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      )
    };
  }
  return { key: throttle.key, response: null };
}

export async function POST(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  const body = await readRemovalRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = removeSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Check the student number, removal reason, confirmation, and current password." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
  if (parsed.data.reason === "OTHER" && parsed.data.notes.trim().length < 4) {
    return NextResponse.json(
      { error: "Add a brief explanation when selecting Other reason." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const throttle = await checkRemovalPasswordThrottle(request, manager.id);
  if (throttle.response) return throttle.response;

  const studentNumber = parsed.data.studentNumber.trim().toUpperCase();
  const now = new Date();
  try {
    const result = await withConfirmedAdminTransaction(
      manager,
      schoolId,
      parsed.data.currentPassword,
      async transaction => {
        // Share the school-wide directory-write lock with CSV imports and
        // directory-request approvals before acquiring student row locks.
        await transaction.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtext(${`student-directory-import:${schoolId}`}))
        `;

        // Match public registration's serialization order on the directory row.
        // Check archive state only after taking this row lock so concurrent archive
        // requests cannot both pass a stale pre-lock read.
        const directories = await transaction.$queryRaw<Array<{
          fullName: string;
          email: string;
          updatedAt: Date;
        }>>`
          SELECT "fullName", "email", "updatedAt"
          FROM "StudentDirectory"
          WHERE "schoolId" = ${schoolId}
            AND upper(btrim("studentNumber")) = ${studentNumber}
          FOR UPDATE
        `;
        const directory = directories[0] ?? null;
        const existing = await transaction.studentSchoolRemoval.findUnique({
          where: { schoolId_studentNumber: { schoolId, studentNumber } },
          select: { restoredAt: true }
        });
        if (existing && !existing.restoredAt) throw new Error("ALREADY_REMOVED");

        // Re-read/lock a portal account that may have been created concurrently.
        const accounts = await transaction.$queryRaw<Array<{
          id: string;
          fullName: string;
          email: string;
          updatedAt: Date;
          disabledAt: Date | null;
        }>>`
          SELECT "id", "fullName", "email", "updatedAt", "disabledAt"
          FROM "User"
          WHERE "schoolId" = ${schoolId}
            AND "role" = 'STUDENT'
            AND upper(btrim("studentNumber")) = ${studentNumber}
          FOR UPDATE
        `;
        const account = accounts[0] ?? null;
        const classCount = await transaction.enrollment.count({
          where: {
            studentNumber: { equals: studentNumber, mode: "insensitive" },
            subject: { schoolId }
          }
        });
        if (!account && !directory && !classCount) throw new Error("STUDENT_NOT_FOUND");
        if (Boolean(account) !== Boolean(parsed.data.accountId) ||
            (account && account.id !== parsed.data.accountId)) throw new Error("ROSTER_CHANGED");
        if (Boolean(directory) !== Boolean(parsed.data.directoryUpdatedAt) ||
            (directory && directory.updatedAt.getTime() !== new Date(parsed.data.directoryUpdatedAt!).getTime())) {
          throw new Error("ROSTER_CHANGED");
        }
        if (account && (!parsed.data.updatedAt ||
            account.updatedAt.getTime() !== new Date(parsed.data.updatedAt).getTime())) {
          throw new Error("ROSTER_CHANGED");
        }
        if (account?.disabledAt) throw new Error("ACCOUNT_ALREADY_DISABLED");

        const fullName = account?.fullName || directory?.fullName || parsed.data.fullName;
        const email = account?.email || directory?.email || parsed.data.email || null;
        const removal = await transaction.studentSchoolRemoval.upsert({
          where: { schoolId_studentNumber: { schoolId, studentNumber } },
          create: {
            schoolId,
            studentNumber,
            fullName,
            email,
            reason: parsed.data.reason,
            notes: parsed.data.notes || null,
            removedAt: now,
            removedById: manager.id
          },
          update: {
            fullName,
            email,
            reason: parsed.data.reason,
            notes: parsed.data.notes || null,
            removedAt: now,
            removedById: manager.id,
            restoredAt: null,
            restoredById: null
          },
          select: { id: true }
        });
        if (account) {
          const disabled = await transaction.user.updateMany({
            where: {
              id: account.id,
              schoolId,
              role: "STUDENT",
              disabledAt: null,
              updatedAt: account.updatedAt
            },
            data: {
              disabledAt: now,
              emailVerifiedAt: null,
              emailIdentityChangedAt: now,
              passwordChangedAt: now
            }
          });
          if (disabled.count !== 1) throw new Error("ROSTER_CHANGED");
          await transaction.passwordResetToken.deleteMany({ where: { userId: account.id } });
          await transaction.emailChangeToken.deleteMany({ where: { userId: account.id } });
          await transaction.securityOtp.deleteMany({ where: { userId: account.id } });
        }
        await transaction.auditEvent.create({
          data: {
            actorId: manager.id,
            action: "manually removed student from active school roster: " + parsed.data.reason,
            entity: "student-school-removal",
            entityId: removal.id
          }
        });
        return { archived: true, hadPortalAccount: Boolean(account) };
      }
    );

    await clearAuthThrottle(throttle.key).catch(() => undefined);
    let driveAccessCleanupPending = false;
    if (result.hadPortalAccount && parsed.data.accountId) {
      try {
        const cleanup = await reconcileGoogleDrivePermissionEntitlements({
          schoolId,
          recipientUserId: parsed.data.accountId,
          purpose: "CLASS_MATERIAL"
        });
        driveAccessCleanupPending = cleanup.pending > 0;
      } catch (cause) {
        console.error("Archived student Drive permission cleanup deferred:", cause);
        driveAccessCleanupPending = true;
      }
    }
    return NextResponse.json(
      { ok: true, ...result, driveAccessCleanupPending },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const authFailure = adminAuthorizationFailure(error);
    if (authFailure) return authFailure;
    if (error instanceof Error && error.message === "ALREADY_REMOVED") {
      return NextResponse.json({ error: "This student is already archived. Refresh the roster." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "STUDENT_NOT_FOUND") {
      return NextResponse.json(
        { error: "No matching student account, directory record, or class roster entry was found in this school." },
        { status: 404 }
      );
    }
    if (error instanceof Error && error.message === "ROSTER_CHANGED") {
      return NextResponse.json(
        { error: "The student record changed while you were reviewing it. Refresh the roster and try again." },
        { status: 409 }
      );
    }
    if (error instanceof Error && error.message === "ACCOUNT_ALREADY_DISABLED") {
      return NextResponse.json(
        { error: "This portal account is already disabled. Contact the portal administrator before changing this record." },
        { status: 409 }
      );
    }
    throw error;
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  const body = await readRemovalRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = restoreSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Confirm the archived student record and enter your current password." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  const throttle = await checkRemovalPasswordThrottle(request, manager.id);
  if (throttle.response) return throttle.response;

  const studentNumber = parsed.data.studentNumber.trim().toUpperCase();
  const now = new Date();
  try {
    const result = await withConfirmedAdminTransaction(
      manager,
      schoolId,
      parsed.data.currentPassword,
      async transaction => {
        const rows = await transaction.$queryRaw<Array<{
          id: string;
          removedAt: Date;
          restoredAt: Date | null;
        }>>`
          SELECT "id", "removedAt", "restoredAt"
          FROM "StudentSchoolRemoval"
          WHERE "schoolId" = ${schoolId}
            AND "studentNumber" = ${studentNumber}
          FOR UPDATE
        `;
        const removal = rows[0];
        if (!removal || removal.restoredAt ||
            removal.removedAt.getTime() !== new Date(parsed.data.updatedAt).getTime()) {
          throw new Error("REMOVAL_CHANGED");
        }

        const accounts = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "User"
          WHERE "schoolId" = ${schoolId}
            AND "role" = 'STUDENT'
            AND upper(btrim("studentNumber")) = ${studentNumber}
          FOR UPDATE
        `;
        const account = accounts[0] ?? null;
        const restored = await transaction.studentSchoolRemoval.updateMany({
          where: {
            id: removal.id,
            schoolId,
            restoredAt: null,
            removedAt: removal.removedAt
          },
          data: { restoredAt: now, restoredById: manager.id }
        });
        if (restored.count !== 1) throw new Error("REMOVAL_CHANGED");
        if (account) {
          await transaction.user.updateMany({
            where: { id: account.id, schoolId, role: "STUDENT" },
            data: {
              disabledAt: null,
              emailVerifiedAt: null,
              emailIdentityChangedAt: now,
              passwordChangedAt: now
            }
          });
          await transaction.passwordResetToken.deleteMany({ where: { userId: account.id } });
          await transaction.emailChangeToken.deleteMany({ where: { userId: account.id } });
          await transaction.securityOtp.deleteMany({ where: { userId: account.id } });
        }
        await transaction.auditEvent.create({
          data: {
            actorId: manager.id,
            action: "restored student to active school roster; email OTP required",
            entity: "student-school-removal",
            entityId: removal.id
          }
        });
        return { restored: true, emailOtpRequired: Boolean(account) };
      }
    );

    await clearAuthThrottle(throttle.key).catch(() => undefined);
    return NextResponse.json(
      { ok: true, ...result },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const authFailure = adminAuthorizationFailure(error);
    if (authFailure) return authFailure;
    if (error instanceof Error && error.message === "REMOVAL_CHANGED") {
      return NextResponse.json(
        { error: "This archive record changed or was already restored. Refresh the roster." },
        { status: 409 }
      );
    }
    throw error;
  }
}
