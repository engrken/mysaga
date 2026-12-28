import { NextResponse } from "next/server";
import { z } from "zod";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { TenantManagerContextError, withTenantManagerContextTransaction } from "@/lib/tenant-context";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

type Context = { params: Promise<{ schoolId: string }> };
const listSchema = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) });
const pageSize = 20;

async function lockActivitySchool(
  transaction: Parameters<Parameters<typeof withTenantManagerContextTransaction>[2]>[0],
  schoolId: string
): Promise<void> {
  const rows = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "School"
    WHERE "id" = ${schoolId}
    FOR SHARE
  `;
  if (rows.length !== 1) throw new Error("SCHOOL_NOT_FOUND");
}

async function listSchoolActivity(
  transaction: Parameters<Parameters<typeof withTenantManagerContextTransaction>[2]>[0],
  schoolId: string,
  page: number
) {
  return transaction.auditEvent.findMany({
    where: {
      OR: [
        { actor: { schoolId }, entity: { not: "score" } },
        { entity: "school", entityId: schoolId }
      ]
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize + 1,
    select: {
      id: true,
      action: true,
      entity: true,
      createdAt: true,
      actor: { select: { fullName: true, role: true } }
    }
  });
}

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
    const rows = admin.isTenantManager
      ? await withTenantManagerContextTransaction(
          { id: admin.id, email: admin.email, schoolId: admin.schoolId },
          configuredTenantManagerEmail(),
          async transaction => {
            await lockActivitySchool(transaction, schoolId);
            return listSchoolActivity(transaction, schoolId, parsed.data.page);
          }
        )
      : await withSchoolPrincipalContextTransaction(
          {
            id: admin.id,
            schoolId,
            role: "TEACHER",
            isDemo: admin.isDemo
          },
          async transaction => {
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
              select: { id: true }
            });
            if (!actor) throw new Error("SCHOOL_ADMIN_ACCESS_REVOKED");
            return listSchoolActivity(transaction, schoolId, parsed.data.page);
          }
        );

    return NextResponse.json({
      events: rows.slice(0, pageSize),
      hasMore: rows.length > pageSize,
      page: parsed.data.page
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof TenantManagerContextError ||
        (error instanceof Error && (
          error.message === "SCHOOL_ADMIN_ACCESS_REVOKED" ||
          error instanceof SchoolPrincipalContextError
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
    if (error instanceof SchoolPrincipalContextError) {
      return NextResponse.json(
        { error: "The school workspace is not active for activity access." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw error;
  }
}
