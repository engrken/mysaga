import { NextResponse } from "next/server";
import { z } from "zod";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import {
  SchoolPrincipalContextError,
  withSchoolAdminAuthorityTransaction,
  type SchoolAdminAuthorityPrincipal,
} from "@/lib/tenant-context";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";

type Context = { params: Promise<{ schoolId: string }> };
const MAX_REQUEST_BYTES = 2048;
const decisionSchema = z.object({
  requestId: z.string().min(1).max(128),
  decision: z.enum(["APPROVE", "REJECT"]),
});
class DirectoryRequestError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}
type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;

function authorityFor(admin: SchoolAdminSession): SchoolAdminAuthorityPrincipal {
  if (admin.role !== "TEACHER" || !Number.isSafeInteger(admin.sessionVersion) || admin.sessionVersion < 0) {
    throw new SchoolPrincipalContextError();
  }
  return {
    id: admin.id,
    schoolId: admin.schoolId,
    role: "TEACHER",
    sessionVersion: admin.sessionVersion,
    isDemo: admin.isDemo,
    email: admin.email,
    isTenantManager: admin.isTenantManager,
    configuredTenantManagerEmail: configuredTenantManagerEmail(),
  };
}

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(_request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return reply({ error: "School administrator access is required." }, 403);

  try {
    const principal = authorityFor(admin);
    const requests = await withSchoolAdminAuthorityTransaction(principal, schoolId, tx =>
      tx.studentDirectoryRequest.findMany({
        where: { schoolId, status: "PENDING" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 50,
        select: {
          id: true, studentNumber: true, firstName: true, middleName: true, lastName: true,
          fullName: true, email: true, courseProgram: true, yearLevel: true, section: true, createdAt: true,
        },
      })
    );
    return reply({ requests });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
    }
    throw error;
  }
}

export async function PATCH(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) {
    return reply({ error: "Cross-origin directory-request decisions are not allowed." }, 403);
  }
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return reply({ error: "School administrator access is required." }, 403);

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return reply({ error: tooLarge ? "Request body is too large." : "Invalid request body." }, tooLarge ? 413 : 400);
  }
  const parsed = decisionSchema.safeParse(rawBody);
  if (!parsed.success) return reply({ error: "Select a valid student request and decision." }, 400);

  try {
    const principal = authorityFor(admin);
    const result = await withSchoolAdminAuthorityTransaction(principal, schoolId, async tx => {
      const studentRequest = await tx.studentDirectoryRequest.findFirst({
        where: { id: parsed.data.requestId, schoolId, status: "PENDING" },
      });
      if (!studentRequest) {
        throw new DirectoryRequestError("This request has already been reviewed or is not part of this school.", 409);
      }

      if (parsed.data.decision === "REJECT") {
        const updated = await tx.studentDirectoryRequest.updateMany({
          where: { id: studentRequest.id, schoolId, status: "PENDING" },
          data: { status: "REJECTED", reviewedById: admin.id, reviewedAt: new Date() },
        });
        if (updated.count !== 1) {
          throw new DirectoryRequestError("This request has already been reviewed. Refresh the list.", 409);
        }
        await tx.auditEvent.create({
          data: {
            actorId: admin.id,
            action: "rejected student directory request",
            entity: "student-directory-request",
            entityId: studentRequest.id,
          },
        });
        return { decision: "REJECTED" as const, studentNumber: studentRequest.studentNumber };
      }

      const [directoryConflict, accountConflict] = await Promise.all([
        tx.studentDirectory.findFirst({
          where: {
            schoolId,
            OR: [
              { studentNumber: { equals: studentRequest.studentNumber, mode: "insensitive" } },
              { email: { equals: studentRequest.email, mode: "insensitive" } },
            ],
          },
          select: { studentNumber: true },
        }),
        tx.user.findFirst({
          where: {
            schoolId, role: "STUDENT",
            OR: [
              { studentNumber: { equals: studentRequest.studentNumber, mode: "insensitive" } },
              { email: { equals: studentRequest.email, mode: "insensitive" } },
            ],
          },
          select: { id: true },
        }),
      ]);
      if (directoryConflict) {
        throw new DirectoryRequestError("A directory entry already uses this Student ID or email. Reconcile the existing record before approving.", 409);
      }
      if (accountConflict) {
        throw new DirectoryRequestError("A student account already uses this Student ID or email. Reconcile the existing account before approving.", 409);
      }

      const updated = await tx.studentDirectoryRequest.updateMany({
        where: { id: studentRequest.id, schoolId, status: "PENDING" },
        data: { status: "APPROVED", reviewedById: admin.id, reviewedAt: new Date() },
      });
      if (updated.count !== 1) {
        throw new DirectoryRequestError("This request has already been reviewed. Refresh the list.", 409);
      }

      await tx.studentDirectory.create({
        data: {
          schoolId, studentNumber: studentRequest.studentNumber,
          firstName: studentRequest.firstName, middleName: studentRequest.middleName,
          lastName: studentRequest.lastName, fullName: studentRequest.fullName,
          email: studentRequest.email, courseProgram: studentRequest.courseProgram,
          yearLevel: studentRequest.yearLevel, section: studentRequest.section,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorId: admin.id,
          action: "approved student directory request and created directory record",
          entity: "student-directory-request",
          entityId: studentRequest.id,
        },
      });
      return { decision: "APPROVED" as const, studentNumber: studentRequest.studentNumber };
    });
    return reply({ ok: true, ...result });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
    }
    if (error instanceof DirectoryRequestError) return reply({ error: error.message }, error.status);
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return reply({ error: "A matching student directory record already exists. Refresh the roster and review the existing record." }, 409);
    }
    return reply({ error: "Could not review this student request. Please refresh and try again." }, 500);
  }
}
