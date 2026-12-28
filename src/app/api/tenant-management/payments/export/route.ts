import { NextResponse } from "next/server";
import { configuredTenantManagerEmail, requireTenantManager } from "@/lib/auth";
import { TenantManagerContextError, withTenantManagerContextTransaction } from "@/lib/tenant-context";
import { csvCell } from "@/lib/tenant-operations";
import { isTenantBillingMaintenanceEnabled, TENANT_BILLING_MAINTENANCE_MESSAGE } from "@/lib/tenant-billing-maintenance";

export async function GET(request: Request) {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json(
    { error: "Tenant manager access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );

  const schoolId = new URL(request.url).searchParams.get("schoolId")?.trim() ?? "";
  if (schoolId.length > 160) return NextResponse.json(
    { error: "Invalid school filter." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  try {
    const rows = await withTenantManagerContextTransaction(
      { id: manager.id, email: manager.email, schoolId: manager.schoolId },
      configuredTenantManagerEmail(),
      async transaction => {
        if (schoolId) {
          const schools = await transaction.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
            FROM "School"
            WHERE "id" = ${schoolId}
            FOR SHARE
          `;
          if (schools.length !== 1) throw new Error("SCHOOL_NOT_FOUND");
        }

        return transaction.tenantPayment.findMany({
          where: schoolId ? { schoolId } : undefined,
          orderBy: [{ paidAt: "desc" }, { id: "desc" }],
          take: 10001,
          select: {
            amount: true,
            currency: true,
            method: true,
            reference: true,
            paidAt: true,
            coverageFrom: true,
            coverageTo: true,
            note: true,
            recordedBy: true,
            school: { select: { name: true, slug: true } }
          }
        });
      }
    );

    if (rows.length > 10000) {
      return NextResponse.json({
        error: "This report exceeds 10,000 payments. Choose an individual school to export a smaller report."
      }, { status: 413, headers: { "Cache-Control": "no-store" } });
    }

    const header = [
      "School",
      "School slug",
      "Paid date",
      "Currency",
      "Amount",
      "Method",
      "Reference",
      "Coverage from",
      "Coverage through",
      "Note",
      "Recorded by"
    ];
    const contents = [
      header.map(csvCell).join(","),
      ...rows.map(row => [
        row.school.name,
        row.school.slug,
        row.paidAt,
        row.currency,
        row.amount.toFixed(2),
        row.method,
        row.reference,
        row.coverageFrom,
        row.coverageTo,
        row.note,
        row.recordedBy
      ].map(csvCell).join(","))
    ].join("\r\n");

    return new Response("\uFEFF" + contents, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="saga-payments-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    if (error instanceof TenantManagerContextError) {
      return NextResponse.json(
        { error: "Platform administrator access is no longer valid. Refresh the page and sign in again." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
      return NextResponse.json(
        { error: "School workspace not found." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw error;
  }
}
