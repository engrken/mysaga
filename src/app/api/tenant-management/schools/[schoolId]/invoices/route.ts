import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { requireTenantManager } from "@/lib/auth";
import { normalizePositivePhpAmount } from "@/lib/money";
import {
  isTenantBillingMaintenanceEnabled,
  TENANT_BILLING_MAINTENANCE_MESSAGE
} from "@/lib/tenant-billing-maintenance";
import { sendPortalEmail } from "@/lib/mailer";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  InvalidRequestBodyError,
  RequestBodyTooLargeError,
  readJsonBodyLimited
} from "@/lib/request-body";
import {
  TenantManagerAuthorizationError,
  withTenantManagerAuthorizationTransaction
} from "@/lib/tenant-manager-transaction";

type Context = { params: Promise<{ schoolId: string }> };
const INVOICE_REQUEST_BODY_LIMIT = 2_048;
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createSchema = z.object({
  description: z.string().trim().min(2).max(200),
  amount: z.string().trim().refine(
    value => normalizePositivePhpAmount(value) !== null,
    "Enter a positive PHP amount up to 10,000,000.00 with no more than two decimal places."
  ),
  dueAt: dateOnly,
  note: z.string().trim().max(500).optional()
});
const updateSchema = z.object({
  invoiceId: z.string().min(1).max(100),
  status: z.enum(["PAID", "VOID"]),
  method: z.string().trim().min(2).max(40).optional(),
  reference: z.string().trim().max(120).optional()
});

type LimitedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readInvoiceRequestBody(request: Request): Promise<LimitedJsonResult> {
  try {
    return {
      ok: true,
      value: await readJsonBodyLimited(request, INVOICE_REQUEST_BODY_LIMIT)
    };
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

async function lockBillingSchool(
  transaction: Prisma.TransactionClient,
  schoolId: string
): Promise<{ id: string; name: string; billingEmail: string | null }> {
  const rows = await transaction.$queryRaw<Array<{
    id: string;
    name: string;
    billingEmail: string | null;
  }>>`
    SELECT "id", "name", "billingEmail"
    FROM "School"
    WHERE "id" = ${schoolId}
    FOR SHARE
  `;
  const school = rows[0];
  if (!school) throw new Error("SCHOOL_NOT_FOUND");
  // The platform manager can manage invoices and inspect payment history for
  // inactive schools; the target row remains locked during the operation.
  return school;
}

function billingAuthorizationFailure(error: unknown): NextResponse | null {
  if (error instanceof TenantManagerAuthorizationError) {
    return NextResponse.json(
      { error: "Platform administrator access is no longer valid. Sign in again." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
    return NextResponse.json(
      { error: "School workspace not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "INVOICE_NOT_FOUND") {
    return NextResponse.json(
      { error: "Invoice not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "INVOICE_NOT_ISSUED") {
    return NextResponse.json(
      { error: "Only issued invoices can be marked paid or voided." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "DUPLICATE_PAYMENT_REFERENCE") {
    return NextResponse.json(
      { error: "That payment reference is already recorded for this school." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "INVOICE_CHANGED") {
    return NextResponse.json(
      { error: "This invoice changed in another session. Refresh and try again." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}

export async function GET(_request: Request, { params }: Context) {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json(
    { error: "Platform administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );

  const { schoolId } = await params;
  try {
    const invoices = await withTenantManagerAuthorizationTransaction(
      manager,
      async transaction => {
        await lockBillingSchool(transaction, schoolId);
        return transaction.tenantInvoice.findMany({
          where: { schoolId },
          orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
          take: 100,
          select: {
            id: true,
            invoiceNumber: true,
            description: true,
            amount: true,
            currency: true,
            issuedAt: true,
            dueAt: true,
            status: true,
            paidAt: true,
            note: true
          }
        });
      }
    );
    return NextResponse.json({
      invoices: invoices.map(invoice => ({ ...invoice, amount: invoice.amount.toFixed(2) }))
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const response = billingAuthorizationFailure(error);
    if (response) return response;
    throw error;
  }
}

export async function POST(request: Request, { params }: Context) {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json(
    { error: "Platform administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );

  const { schoolId } = await params;
  const body = await readInvoiceRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = createSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Enter an invoice description, amount, and valid due date." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  const normalizedAmount = normalizePositivePhpAmount(parsed.data.amount);
  if (!normalizedAmount) return NextResponse.json(
    { error: "Enter a valid PHP amount with no more than two decimal places." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
  const dueAt = new Date(`${parsed.data.dueAt}T00:00:00.000Z`);
  if (Number.isNaN(dueAt.getTime()) || dueAt.toISOString().slice(0, 10) !== parsed.data.dueAt) {
    return NextResponse.json(
      { error: "Choose a valid invoice due date." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const invoiceNumber = `SAGA-${new Date().toISOString().slice(0, 7).replace("-", "")}-${randomBytes(4).toString("hex").toUpperCase()}`;
  try {
    const created = await withTenantManagerAuthorizationTransaction(
      manager,
      async (transaction, actor) => {
        const school = await lockBillingSchool(transaction, schoolId);
        const firstAdmin = await transaction.user.findFirst({
          where: { schoolId, isSchoolAdmin: true },
          orderBy: { createdAt: "asc" },
          select: { email: true }
        });

        const invoice = await transaction.tenantInvoice.create({
          data: {
            schoolId,
            invoiceNumber,
            description: parsed.data.description,
            amount: new Prisma.Decimal(normalizedAmount),
            dueAt,
            note: parsed.data.note || null,
            recordedBy: actor.email
          },
          select: {
            id: true,
            invoiceNumber: true,
            description: true,
            amount: true,
            currency: true,
            issuedAt: true,
            dueAt: true,
            status: true,
            paidAt: true,
            note: true
          }
        });
        await transaction.auditEvent.create({
          data: {
            actorId: actor.id,
            action: `issued manual invoice ${invoiceNumber}`,
            entity: "tenant-invoice",
            entityId: invoice.id
          }
        });
        return {
          invoice,
          schoolName: school.name,
          recipient: school.billingEmail || firstAdmin?.email || null
        };
      }
    );

    let emailSent = false;
    if (created.recipient) {
      try {
        await sendPortalEmail({
          to: created.recipient,
          subject: `SAGA invoice ${created.invoice.invoiceNumber}`,
          text: `A manual invoice has been issued for ${created.schoolName}.\n\nInvoice: ${created.invoice.invoiceNumber}\nDescription: ${created.invoice.description}\nAmount: ${created.invoice.currency} ${created.invoice.amount.toFixed(2)}\nDue date: ${created.invoice.dueAt.toISOString().slice(0, 10)}\n\nIf you have questions, contact your SAGA platform administrator.`
        });
        emailSent = true;
      } catch (error) {
        console.error("SAGA_TENANT_INVOICE_EMAIL_FAILED", error instanceof Error ? error.message : "unknown");
      }
    }

    return NextResponse.json({
      ok: true,
      invoice: { ...created.invoice, amount: created.invoice.amount.toFixed(2) },
      emailSent
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = billingAuthorizationFailure(error);
    if (response) return response;
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return NextResponse.json(
        { error: "The invoice number could not be reserved. Please try again." },
        { status: 409, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw error;
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json(
    { error: "Platform administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );

  const { schoolId } = await params;
  const body = await readInvoiceRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = updateSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Choose a valid invoice status and payment method." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
  if (parsed.data.status === "PAID" && !parsed.data.method) {
    return NextResponse.json(
      { error: "Enter the payment method before marking an invoice paid." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const updated = await withTenantManagerAuthorizationTransaction(
      manager,
      async (transaction, actor) => {
        await lockBillingSchool(transaction, schoolId);

        const invoices = await transaction.$queryRaw<Array<{
          id: string;
          status: string;
          amount: Prisma.Decimal;
          currency: string;
          dueAt: Date;
          invoiceNumber: string;
        }>>`
          SELECT "id", "status", "amount", "currency", "dueAt", "invoiceNumber"
          FROM "TenantInvoice"
          WHERE "id" = ${parsed.data.invoiceId}
            AND "schoolId" = ${schoolId}
          FOR UPDATE
        `;
        const invoice = invoices[0];
        if (!invoice) throw new Error("INVOICE_NOT_FOUND");
        if (invoice.status !== "ISSUED") throw new Error("INVOICE_NOT_ISSUED");

        const now = new Date();
        if (parsed.data.status === "PAID") {
          const reference = parsed.data.reference?.trim() || invoice.invoiceNumber;
          const referenceLock = `tenant-payment-reference:${schoolId}:${reference}`;
          await transaction.$queryRaw`
            SELECT pg_advisory_xact_lock(hashtext(${referenceLock}))::text
          `;
          const previous = await transaction.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
            FROM "TenantPayment"
            WHERE "schoolId" = ${schoolId}
              AND "reference" = ${reference}
            FOR UPDATE
          `;
          if (previous.length > 0) throw new Error("DUPLICATE_PAYMENT_REFERENCE");

          const saved = await transaction.tenantInvoice.updateMany({
            where: { id: invoice.id, schoolId, status: "ISSUED" },
            data: { status: "PAID", paidAt: now }
          });
          if (saved.count !== 1) throw new Error("INVOICE_CHANGED");

          await transaction.tenantPayment.create({
            data: {
              schoolId,
              amount: invoice.amount,
              currency: invoice.currency,
              method: parsed.data.method!,
              reference,
              paidAt: now,
              coverageTo: invoice.dueAt,
              note: `Payment for invoice ${invoice.invoiceNumber}`,
              recordedBy: actor.email
            }
          });
        } else {
          const saved = await transaction.tenantInvoice.updateMany({
            where: { id: invoice.id, schoolId, status: "ISSUED" },
            data: { status: "VOID", paidAt: null }
          });
          if (saved.count !== 1) throw new Error("INVOICE_CHANGED");
        }

        await transaction.auditEvent.create({
          data: {
            actorId: actor.id,
            action: parsed.data.status === "PAID"
              ? `recorded payment for invoice ${invoice.invoiceNumber}`
              : `voided invoice ${invoice.invoiceNumber}`,
            entity: "tenant-invoice",
            entityId: invoice.id
          }
        });
        return transaction.tenantInvoice.findUniqueOrThrow({
          where: { id: invoice.id },
          select: {
            id: true,
            invoiceNumber: true,
            description: true,
            amount: true,
            currency: true,
            issuedAt: true,
            dueAt: true,
            status: true,
            paidAt: true,
            note: true
          }
        });
      }
    );
    return NextResponse.json(
      { ok: true, invoice: { ...updated, amount: updated.amount.toFixed(2) } },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const response = billingAuthorizationFailure(error);
    if (response) return response;
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json(
        { error: "That payment reference is already recorded for this school." },
        { status: 409, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw error;
  }
}
