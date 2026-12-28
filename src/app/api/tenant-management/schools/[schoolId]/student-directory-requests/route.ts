import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import {
  configuredTenantManagerEmail,
  requireSchoolAdmin
} from "@/lib/auth";
import { prisma } from "@/lib/prisma";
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
const REVIEW_REQUEST_BODY_LIMIT = 2_048;
const decisionSchema = z.object({
  requestId: z.string().min(1).max(128),
  decision: z.enum(["APPROVE", "REJECT"])
});

class DirectoryRequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "DirectoryRequestError";
  }
}

type LimitedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readReviewRequestBody(request: Request): Promise<LimitedJsonResult> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, REVIEW_REQUEST_BODY_LIMIT) };
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Request body exceeds the 2 KiB limit." },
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

async function lockActiveSchool(
  transaction: Prisma.TransactionClient,
  schoolId: string
): Promise<void> {
  const schools = await transaction.$queryRaw<Array<{
    id: string;
    isActive: boolean;
    subscriptionStatus: string;
    subscriptionExpiresAt: Date | null;
  }>>`
    SELECT "id", "isActive", "subscriptionStatus", "subscriptionExpiresAt"
    FROM "School"
    WHERE "id" = ${schoolId}
    FOR SHARE
  `;
  const school = schools[0];
  if (!school) throw new Error("SCHOOL_NOT_FOUND");
  if (!school.isActive || school.subscriptionStatus !== "ACTIVE" ||
      (school.subscriptionExpiresAt && school.subscriptionExpiresAt <= new Date())) {
    throw new Error("SCHOOL_NOT_ACTIVE");
  }
}

/**
 * Revalidate the administrator and target School inside the transaction used
 * by the directory-request read or decision. Platform managers remain a
 * separate cross-school exception, not a school-principal capability.
 */
async function withDirectoryRequestAdminTransaction<TResult>(
  admin: SchoolAdminSession,
  schoolId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (admin.isTenantManager) {
    return prisma.$transaction(async transaction => {
      const actors = await transaction.$queryRaw<Array<{
        id: string;
        email: string;
        tenantManagerEmail: string | null;
      }>>`
        SELECT "id", "email", "tenantManagerEmail"
        FROM "User"
        WHERE "id" = ${admin.id}
          AND lower("email") = ${admin.email.trim().toLowerCase()}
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

      await lockActiveSchool(transaction, schoolId);
      return operation(transaction);
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  return withSchoolPrincipalContextTransaction({
    id: admin.id,
    schoolId,
    role: "TEACHER",
    isDemo: admin.isDemo
  }, async transaction => {
    const actors = await transaction.user.findMany({
      where: {
        id: admin.id,
        schoolId,
        email: admin.email,
        role: "TEACHER",
        isSchoolAdmin: true,
        disabledAt: null,
        emailVerifiedAt: { not: null }
      },
      select: { id: true },
      take: 1
    });
    if (actors.length !== 1) throw new Error("SCHOOL_ADMIN_ACCESS_REVOKED");

    await lockActiveSchool(transaction, schoolId);
    return operation(transaction);
  });
}

function authorizationFailure(error: unknown): NextResponse | null {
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
  if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
    return NextResponse.json(
      { error: "School workspace not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "SCHOOL_NOT_ACTIVE") {
    return NextResponse.json(
      { error: "This school workspace is not active for student request review." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}

type PendingDirectoryRequest = {
  id: string;
  studentNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  fullName: string;
  email: string;
  courseProgram: string;
  yearLevel: string;
  section: string;
};

export async function GET(_request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  try {
    const requests = await withDirectoryRequestAdminTransaction(
      admin,
      schoolId,
      transaction => transaction.studentDirectoryRequest.findMany({
        where: { schoolId, status: "PENDING" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 50,
        select: {
          id: true,
          studentNumber: true,
          firstName: true,
          middleName: true,
          lastName: true,
          fullName: true,
          email: true,
          courseProgram: true,
          yearLevel: true,
          section: true,
          createdAt: true
        }
      })
    );
    return NextResponse.json(
      { requests },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    const response = authorizationFailure(error);
    if (response) return response;
    throw error;
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  const body = await readReviewRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = decisionSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Select a valid student request and decision." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  try {
    const result = await withDirectoryRequestAdminTransaction(
      admin,
      schoolId,
      async transaction => {
        // Lock the exact school-scoped pending request before reading its data.
        const requestRows = await transaction.$queryRaw<PendingDirectoryRequest[]>`
          SELECT "id", "studentNumber", "firstName", "middleName", "lastName",
                 "fullName", "email", "courseProgram", "yearLevel", "section"
          FROM "StudentDirectoryRequest"
          WHERE "id" = ${parsed.data.requestId}
            AND "schoolId" = ${schoolId}
            AND "status" = 'PENDING'
          FOR UPDATE
        `;
        const studentRequest = requestRows[0];
        if (!studentRequest) {
          throw new DirectoryRequestError(
            "This request has already been reviewed or is not part of this school.",
            409
          );
        }

        const reviewedAt = new Date();
        if (parsed.data.decision === "REJECT") {
          const updated = await transaction.studentDirectoryRequest.updateMany({
            where: { id: studentRequest.id, schoolId, status: "PENDING" },
            data: { status: "REJECTED", reviewedById: admin.id, reviewedAt }
          });
          if (updated.count !== 1) {
            throw new DirectoryRequestError("This request has already been reviewed. Refresh the list.", 409);
          }
          await transaction.auditEvent.create({
            data: {
              actorId: admin.id,
              action: "rejected student directory request",
              entity: "student-directory-request",
              entityId: studentRequest.id
            }
          });
          return { decision: "REJECTED" as const, studentNumber: studentRequest.studentNumber };
        }

        // Use the same school-wide advisory key as CSV import so approval and
        // bulk import cannot both create a matching directory record.
        await transaction.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtext(${`student-directory-import:${schoolId}`}))
        `;

        const normalizedStudentNumber = studentRequest.studentNumber.trim().toUpperCase();
        const normalizedEmail = studentRequest.email.trim().toLowerCase();
        // Keep the same row-lock order as roster removal and registration:
        // StudentDirectory → StudentSchoolRemoval → User.
        const directoryConflicts = await transaction.$queryRaw<Array<{ studentNumber: string }>>`
          SELECT "studentNumber"
          FROM "StudentDirectory"
          WHERE "schoolId" = ${schoolId}
            AND (
              upper(btrim("studentNumber")) = ${normalizedStudentNumber}
              OR lower(btrim("email")) = ${normalizedEmail}
            )
          FOR UPDATE
        `;
        const activeRemovals = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "StudentSchoolRemoval"
          WHERE "schoolId" = ${schoolId}
            AND upper(btrim("studentNumber")) = ${normalizedStudentNumber}
            AND "restoredAt" IS NULL
          FOR SHARE
        `;
        const accountConflicts = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "User"
          WHERE "schoolId" = ${schoolId}
            AND (
              ("role" = 'STUDENT' AND upper(btrim("studentNumber")) = ${normalizedStudentNumber})
              OR lower(btrim("email")) = ${normalizedEmail}
            )
          FOR SHARE
        `;

        if (directoryConflicts.length > 0) {
          throw new DirectoryRequestError(
            "A directory entry already uses this Student ID or email. Reconcile the existing record before approving.",
            409
          );
        }
        if (accountConflicts.length > 0) {
          throw new DirectoryRequestError(
            "A student account already uses this Student ID or email. Reconcile the existing account before approving.",
            409
          );
        }
        if (activeRemovals.length > 0) {
          throw new DirectoryRequestError(
            "This student is archived in the selected school. Restore the record before approving the request.",
            409
          );
        }

        const updated = await transaction.studentDirectoryRequest.updateMany({
          where: { id: studentRequest.id, schoolId, status: "PENDING" },
          data: { status: "APPROVED", reviewedById: admin.id, reviewedAt }
        });
        if (updated.count !== 1) {
          throw new DirectoryRequestError("This request has already been reviewed. Refresh the list.", 409);
        }

        await transaction.studentDirectory.create({
          data: {
            schoolId,
            studentNumber: normalizedStudentNumber,
            firstName: studentRequest.firstName,
            middleName: studentRequest.middleName,
            lastName: studentRequest.lastName,
            fullName: studentRequest.fullName,
            email: normalizedEmail,
            courseProgram: studentRequest.courseProgram,
            yearLevel: studentRequest.yearLevel,
            section: studentRequest.section
          }
        });
        await transaction.auditEvent.create({
          data: {
            actorId: admin.id,
            action: "approved student directory request and created directory record",
            entity: "student-directory-request",
            entityId: studentRequest.id
          }
        });
        return { decision: "APPROVED" as const, studentNumber: normalizedStudentNumber };
      }
    );
    return NextResponse.json(
      { ok: true, ...result },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    const authResponse = authorizationFailure(error);
    if (authResponse) return authResponse;
    if (error instanceof DirectoryRequestError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json(
        { error: "A matching student directory record already exists. Refresh the roster and review the existing record." },
        { status: 409, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("SAGA_STUDENT_DIRECTORY_REQUEST_REVIEW_FAILED", error instanceof Error ? error.message : "unknown");
    return NextResponse.json(
      { error: "Could not review this student request. Please refresh and try again." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
