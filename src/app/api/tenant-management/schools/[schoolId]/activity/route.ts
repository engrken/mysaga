import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

type Context = { params: Promise<{ schoolId: string }> };
type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;
const listSchema = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) });
const pageSize = 20;

/**
 * Revalidate the administrator for the entire activity read. Local admins are
 * bound to their school-principal capability; platform tenant managers remain
 * a separate cross-school exception so they can inspect archived school history.
 */
async function withSchoolActivityReadTransaction<TResult>(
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

      // An inactive school's history remains visible to the platform manager
      // for operational investigation; the row is still locked against change.
      const schools = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "School"
        WHERE "id" = ${schoolId}
        FOR SHARE
      `;
      if (schools.length !== 1) throw new Error("SCHOOL_NOT_FOUND");
      return operation(transaction);
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  return withSchoolPrincipalContextTransaction({
    id: admin.id,
    schoolId,
    role: "TEACHER",
    isDemo: admin.isDemo
  }, async transaction => {
    const actor = await transaction.user.findFirst({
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
    if (!actor) throw new Error("SCHOOL_ADMIN_ACCESS_REVOKED");
    return operation(transaction);
  });
}

function activityAuthorizationFailure(error: unknown): NextResponse | null {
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
  return null;
}

/**
 * Tenant-scoped operations history. Read only, and retrieved when the manager
 * explicitly opens it; no heavy audit queries during dashboard startup.
 */
export async function GET(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  const parsed = listSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json(
    { error: "Invalid activity page." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  try {
    const rows = await withSchoolActivityReadTransaction(
      admin,
      schoolId,
      transaction => transaction.auditEvent.findMany({
        where: {
          OR: [
            { actor: { schoolId }, entity: { not: "score" } },
            { entity: "school", entityId: schoolId }
          ]
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (parsed.data.page - 1) * pageSize,
        take: pageSize + 1,
        select: {
          id: true,
          action: true,
          entity: true,
          createdAt: true,
          actor: { select: { fullName: true, role: true } }
        }
      })
    );
    return NextResponse.json({
      events: rows.slice(0, pageSize),
      hasMore: rows.length > pageSize,
      page: parsed.data.page
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const response = activityAuthorizationFailure(error);
    if (response) return response;
    throw error;
  }
}
