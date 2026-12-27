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
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

type Context = { params: Promise<{ schoolId: string }> };
type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;

const IMPORT_REQUEST_BODY_LIMIT = 2 * 1024 * 1024;
const rowSchema = z.object({
  line: z.number().int().min(2).max(10000).optional(),
  studentNumber: z.string().trim().min(1).max(40),
  firstName: z.string().trim().min(1).max(120),
  middleName: z.string().trim().max(120).nullable().optional(),
  lastName: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  courseProgram: z.string().trim().min(1).max(120),
  yearLevel: z.string().trim().min(1).max(40),
  section: z.string().trim().max(40).nullable().optional()
});
const importSchema = z.object({
  rows: z.array(rowSchema).min(1).max(250),
  currentPassword: z.string().min(1).max(100),
  confirmed: z.literal(true)
});

type LimitedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readImportRequestBody(request: Request): Promise<LimitedJsonResult> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, IMPORT_REQUEST_BODY_LIMIT) };
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Request body exceeds the 2 MiB limit." },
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
 * Password confirmation and the import write must share one transaction.
 * An ordinary school administrator is revalidated using the school-principal
 * context helper. The configured platform manager remains a separate,
 * explicitly cross-school exception rather than an ordinary school principal.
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

      // The platform manager crosses school boundaries, so explicitly lock
      // and revalidate the target school's lifecycle before importing.
      const schools = await transaction.$queryRaw<Array<{
        isActive: boolean;
        subscriptionStatus: string;
        subscriptionExpiresAt: Date | null;
      }>>`
        SELECT "isActive", "subscriptionStatus", "subscriptionExpiresAt"
        FROM "School"
        WHERE "id" = ${schoolId}
        FOR SHARE
      `;
      const school = schools[0];
      if (!school || !school.isActive || school.subscriptionStatus !== "ACTIVE" ||
          (school.subscriptionExpiresAt && school.subscriptionExpiresAt <= new Date())) {
        throw new Error("SCHOOL_NOT_ACTIVE");
      }

      return verifyAndRun(transaction, actor.passwordHash);
    }, { maxWait: 10_000, timeout: 30_000 });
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
  if (error instanceof Error && error.message === "SCHOOL_NOT_ACTIVE") {
    return NextResponse.json(
      { error: "This school is not active for Student Directory imports." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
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
      { error: "Your current administrator password is incorrect." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}

export async function POST(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  const body = await readImportRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = importSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Check the student rows, confirmation, and current password. Up to 250 valid rows may be imported at a time." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  const throttle = await checkAuthThrottle(
    request,
    "tenant-student-directory-import:" + manager.id,
    4,
    undefined,
    "identity"
  );
  if (!throttle.allowed) return NextResponse.json(
    { error: "Too many import attempts. Try again in 15 minutes." },
    { status: 429, headers: { "Cache-Control": "no-store" } }
  );

  const normalizedRows = parsed.data.rows.map((row, index) => ({
    line: row.line ?? index + 2,
    studentNumber: row.studentNumber.trim().toUpperCase(),
    firstName: row.firstName.trim(),
    middleName: row.middleName?.trim() || null,
    lastName: row.lastName.trim(),
    email: row.email.trim().toLowerCase(),
    courseProgram: row.courseProgram.trim(),
    yearLevel: row.yearLevel.trim(),
    section: row.section?.trim() || "A"
  }));

  try {
    const result = await withConfirmedAdminTransaction(
      manager,
      schoolId,
      parsed.data.currentPassword,
      async transaction => {
        const skipped: { line: number; studentNumber: string; reason: string }[] = [];
        const seenNumbers = new Set<string>(), seenEmails = new Set<string>();
        const uniqueRows: typeof normalizedRows = [];
        for (const row of normalizedRows) {
          if (seenNumbers.has(row.studentNumber)) {
            skipped.push({
              line: row.line,
              studentNumber: row.studentNumber,
              reason: "Student Number is duplicated in this upload."
            });
            continue;
          }
          if (seenEmails.has(row.email)) {
            skipped.push({
              line: row.line,
              studentNumber: row.studentNumber,
              reason: "Email is duplicated in this upload."
            });
            continue;
          }
          seenNumbers.add(row.studentNumber);
          seenEmails.add(row.email);
          uniqueRows.push(row);
        }

        // Serialize CSV imports within this school so parallel uploads cannot race each other.
        await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`student-directory-import:${schoolId}`}))`;
        const numbers = [...seenNumbers], emails = [...seenEmails];
        const [directoryMatches, accountMatches, activeRemovals] = await Promise.all([
          transaction.$queryRaw<{ studentNumber: string; email: string }[]>`
            SELECT "studentNumber", "email" FROM "StudentDirectory"
            WHERE "schoolId" = ${schoolId}
              AND (
                upper(btrim("studentNumber")) = ANY(${numbers}::text[])
                OR lower(btrim("email")) = ANY(${emails}::text[])
              )
          `,
          transaction.$queryRaw<{ studentNumber: string | null; email: string; role: string }[]>`
            SELECT "studentNumber", "email", "role" FROM "User"
            WHERE "schoolId" = ${schoolId}
              AND (
                ("role" = 'STUDENT' AND upper(btrim("studentNumber")) = ANY(${numbers}::text[]))
                OR lower(btrim("email")) = ANY(${emails}::text[])
              )
          `,
          transaction.$queryRaw<{ studentNumber: string }[]>`
            SELECT "studentNumber" FROM "StudentSchoolRemoval"
            WHERE "schoolId" = ${schoolId} AND "restoredAt" IS NULL
              AND upper(btrim("studentNumber")) = ANY(${numbers}::text[])
          `
        ]);

        const directoryNumbers = new Set(directoryMatches.map(item => item.studentNumber.trim().toUpperCase()));
        const directoryEmails = new Set(directoryMatches.map(item => item.email.trim().toLowerCase()));
        const accountNumbers = new Set(accountMatches
          .filter(item => item.role === "STUDENT")
          .map(item => item.studentNumber?.trim().toUpperCase())
          .filter((value): value is string => Boolean(value)));
        const accountEmails = new Set(accountMatches.map(item => item.email.trim().toLowerCase()));
        const archivedNumbers = new Set(activeRemovals.map(item => item.studentNumber.trim().toUpperCase()));
        const inserts: {
          schoolId: string; studentNumber: string; firstName: string; middleName: string | null;
          lastName: string; fullName: string; email: string; courseProgram: string; yearLevel: string; section: string;
        }[] = [];

        for (const row of uniqueRows) {
          let reason = "";
          if (archivedNumbers.has(row.studentNumber)) {
            reason = "This student is archived in the selected school. Restore the record before importing.";
          } else if (directoryNumbers.has(row.studentNumber)) {
            reason = "Student Number already exists in the school directory.";
          } else if (directoryEmails.has(row.email)) {
            reason = "Email already exists in the school directory.";
          } else if (accountNumbers.has(row.studentNumber)) {
            reason = "A student portal account already uses this Student Number.";
          } else if (accountEmails.has(row.email)) {
            reason = "A student portal account already uses this email.";
          }
          if (reason) {
            skipped.push({ line: row.line, studentNumber: row.studentNumber, reason });
            continue;
          }
          inserts.push({
            schoolId,
            studentNumber: row.studentNumber,
            firstName: row.firstName,
            middleName: row.middleName,
            lastName: row.lastName,
            fullName: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(" "),
            email: row.email,
            courseProgram: row.courseProgram,
            yearLevel: row.yearLevel,
            section: row.section
          });
        }

        const createdCount = inserts.length
          ? (await transaction.studentDirectory.createMany({ data: inserts, skipDuplicates: true })).count
          : 0;
        const raceSkipped = inserts.length - createdCount;
        if (raceSkipped > 0) skipped.push({
          line: 0,
          studentNumber: "",
          reason: raceSkipped + " record(s) were skipped because a duplicate was detected while saving. No existing record was overwritten."
        });
        const skippedCount = normalizedRows.length - createdCount;
        if (createdCount > 0) {
          await transaction.auditEvent.create({
            data: {
              actorId: manager.id,
              action: "bulk imported " + createdCount + " student directory record(s); skipped " + skippedCount + " row(s)",
              entity: "student-directory-import",
              entityId: schoolId
            }
          });
        }
        return { createdCount, skippedCount, skipped: skipped.slice(0, 100) };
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
    throw error;
  }
}
