import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireTenantManager } from "@/lib/auth";
import { TenantManagerPrincipalContextError, withTenantManagerPrincipalContextTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { normalizePositivePhpAmount } from "@/lib/money";
import { isTenantBillingMaintenanceEnabled, TENANT_BILLING_MAINTENANCE_MESSAGE } from "@/lib/tenant-billing-maintenance";
import { sendPortalEmail } from "@/lib/mailer";

type Context = { params: Promise<{ schoolId: string }> };
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createSchema = z.object({
  description: z.string().trim().min(2).max(200),
  amount: z.string().trim().refine(value => normalizePositivePhpAmount(value) !== null, "Enter a positive PHP amount up to 10,000,000.00 with no more than two decimal places."),
  dueAt: dateOnly,
  note: z.string().trim().max(500).optional()
});

export async function GET(_request: Request, { params }: Context) {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json({ error: "Platform administrator access is required." }, { status: 403 });
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );
  const { schoolId } = await params;
  const result = await withTenantManagerPrincipalContextTransaction({
    id: manager.id,
    schoolId: manager.schoolId,
    email: manager.email,
    sessionVersion: manager.sessionVersion,
    configuredEmail: configuredTenantManagerEmail()
  }, async tx => {
    const school = await tx.school.findUnique({ where: { id: schoolId }, select: { id: true } });
    if (!school) return { kind: "not-found" as const };
    const invoices = await tx.tenantInvoice.findMany({
      where: { schoolId },
      orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
      take: 100,
      select: {
        id: true, invoiceNumber: true, description: true, amount: true, currency: true,
        issuedAt: true, dueAt: true, status: true, paidAt: true, note: true
      }
    });
    return { kind: "ok" as const, invoices };
  }, { readOnly: true }).catch(cause => {
    if (cause instanceof TenantManagerPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (result.kind === "unauthorized") return NextResponse.json({ error: "Your platform administrator session is no longer valid. Sign in again." }, { status: 401 });
  if (result.kind === "not-found") return NextResponse.json({ error: "School workspace not found." }, { status: 404 });
  return NextResponse.json({ invoices: result.invoices.map(invoice => ({ ...invoice, amount: invoice.amount.toFixed(2) })) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin invoice operations are not allowed." }, { status: 403 });
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json({ error: "Platform administrator access is required." }, { status: 403 });
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );
  const { schoolId } = await params;
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 4096);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The invoice request is too large." : "Enter an invoice description, amount, and valid due date." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = createSchema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Enter an invoice description, amount, and valid due date." }, { status: 400 });
  const normalizedAmount = normalizePositivePhpAmount(parsed.data.amount);
  if (!normalizedAmount) return NextResponse.json({ error: "Enter a valid PHP amount with no more than two decimal places." }, { status: 400 });
  const dueAt = new Date(`${parsed.data.dueAt}T00:00:00.000Z`);
  if (Number.isNaN(dueAt.getTime()) || dueAt.toISOString().slice(0, 10) !== parsed.data.dueAt) {
    return NextResponse.json({ error: "Choose a valid invoice due date." }, { status: 400 });
  }
  const invoiceNumber = `SAGA-${new Date().toISOString().slice(0, 7).replace("-", "")}-${randomBytes(4).toString("hex").toUpperCase()}`;
  let result: { kind: "not-found" } | {
    kind: "created";
    school: { id: string; name: string; billingEmail: string | null; users: Array<{ email: string }> };
    invoice: {
      id: string; invoiceNumber: string; description: string; amount: Prisma.Decimal; currency: string;
      issuedAt: Date; dueAt: Date; status: string; paidAt: Date | null; note: string | null;
    };
  };
  try {
    result = await withTenantManagerPrincipalContextTransaction({
    id: manager.id,
    schoolId: manager.schoolId,
    email: manager.email,
    sessionVersion: manager.sessionVersion,
    configuredEmail: configuredTenantManagerEmail()
  }, async tx => {
      const school = await tx.school.findUnique({
        where: { id: schoolId },
        select: { id: true, name: true, billingEmail: true, users: { where: { isSchoolAdmin: true }, orderBy: { createdAt: "asc" }, take: 1, select: { email: true } } }
      });
      if (!school) return { kind: "not-found" as const };
      const invoice = await tx.tenantInvoice.create({
        data: {
          schoolId, invoiceNumber, description: parsed.data.description,
          amount: new Prisma.Decimal(normalizedAmount), dueAt, note: parsed.data.note || null,
          recordedBy: manager.email
        },
        select: {
          id: true, invoiceNumber: true, description: true, amount: true, currency: true,
          issuedAt: true, dueAt: true, status: true, paidAt: true, note: true
        }
      });
      await tx.auditEvent.create({
        data: { actorId: manager.id, action: `issued manual invoice ${invoiceNumber}`, entity: "tenant-invoice", entityId: invoice.id }
      });
      return { kind: "created" as const, school, invoice };
    });
  } catch (cause) {
    if (cause instanceof TenantManagerPrincipalContextError) return NextResponse.json({ error: "Your platform administrator session is no longer valid. Sign in again." }, { status: 401 });
    throw cause;
  }
  if (result.kind === "not-found") return NextResponse.json({ error: "School workspace not found." }, { status: 404 });
  const { school, invoice } = result;
  let emailSent = false;
  const recipient = school.billingEmail || school.users[0]?.email;
  if (recipient) {
    try {
      await sendPortalEmail({
        to: recipient,
        subject: `SAGA invoice ${invoice.invoiceNumber}`,
        text: `A manual invoice has been issued for ${school.name}.\n\nInvoice: ${invoice.invoiceNumber}\nDescription: ${invoice.description}\nAmount: ${invoice.currency} ${invoice.amount.toFixed(2)}\nDue date: ${invoice.dueAt.toISOString().slice(0, 10)}\n\nIf you have questions, contact your SAGA platform administrator.`
      });
      emailSent = true;
    } catch (error) {
      console.error("SAGA_TENANT_INVOICE_EMAIL_FAILED", error instanceof Error ? error.message : "unknown");
    }
  }
  return NextResponse.json({ ok: true, invoice: { ...invoice, amount: invoice.amount.toFixed(2) }, emailSent }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

const updateSchema = z.object({
  invoiceId: z.string().min(1).max(100),
  status: z.enum(["PAID", "VOID"]),
  method: z.string().trim().min(2).max(40).optional(),
  reference: z.string().trim().max(120).optional()
});

export async function PATCH(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin invoice operations are not allowed." }, { status: 403 });
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json({ error: "Platform administrator access is required." }, { status: 403 });
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );
  const { schoolId } = await params;
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 4096);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The invoice update request is too large." : "Choose a valid invoice status and payment method." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = updateSchema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid invoice status and payment method." }, { status: 400 });
  if (parsed.data.status === "PAID" && !parsed.data.method) {
    return NextResponse.json({ error: "Enter the payment method before marking an invoice paid." }, { status: 400 });
  }
  try {
    const outcome = await withTenantManagerPrincipalContextTransaction({
    id: manager.id,
    schoolId: manager.schoolId,
    email: manager.email,
    sessionVersion: manager.sessionVersion,
    configuredEmail: configuredTenantManagerEmail()
  }, async tx => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "TenantInvoice" WHERE "id" = ${parsed.data.invoiceId} AND "schoolId" = ${schoolId} FOR UPDATE`;
      if (!rows.length) return { kind: "not-found" as const };
      const invoice = await tx.tenantInvoice.findFirst({
        where: { id: parsed.data.invoiceId, schoolId },
        select: { id: true, status: true, amount: true, currency: true, dueAt: true, invoiceNumber: true }
      });
      if (!invoice) return { kind: "not-found" as const };
      if (invoice.status !== "ISSUED") return { kind: "not-issued" as const };
      if (parsed.data.status === "PAID" && parsed.data.reference) {
        const duplicate = await tx.tenantPayment.findFirst({
          where: { schoolId, reference: parsed.data.reference }, select: { id: true }
        });
        if (duplicate) throw new Error("DUPLICATE_PAYMENT_REFERENCE");
      }
      const saved = await tx.tenantInvoice.updateMany({
        where: { id: invoice.id, schoolId, status: "ISSUED" },
        data: { status: parsed.data.status, paidAt: parsed.data.status === "PAID" ? new Date() : null }
      });
      if (saved.count !== 1) throw new Error("INVOICE_CHANGED");
      if (parsed.data.status === "PAID") await tx.tenantPayment.create({
        data: {
          schoolId, amount: invoice.amount, currency: invoice.currency,
          method: parsed.data.method!, reference: parsed.data.reference || invoice.invoiceNumber,
          paidAt: new Date(), coverageTo: invoice.dueAt,
          note: `Payment for invoice ${invoice.invoiceNumber}`, recordedBy: manager.email
        }
      });
      await tx.auditEvent.create({
        data: {
          actorId: manager.id,
          action: parsed.data.status === "PAID" ? `recorded payment for invoice ${invoice.invoiceNumber}` : `voided invoice ${invoice.invoiceNumber}`,
          entity: "tenant-invoice", entityId: invoice.id
        }
      });
      const updated = await tx.tenantInvoice.findUniqueOrThrow({
        where: { id: invoice.id },
        select: { id: true, invoiceNumber: true, description: true, amount: true, currency: true, issuedAt: true, dueAt: true, status: true, paidAt: true, note: true }
      });
      return { kind: "updated" as const, invoice: updated };
    });
    if (outcome.kind === "not-found") return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
    if (outcome.kind === "not-issued") return NextResponse.json({ error: "Only issued invoices can be marked paid or voided." }, { status: 409 });
    const updated = outcome.invoice;
    return NextResponse.json({ ok: true, invoice: { ...updated, amount: updated.amount.toFixed(2) } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TenantManagerPrincipalContextError) return NextResponse.json({ error: "Your platform administrator session is no longer valid. Sign in again." }, { status: 401 });
    if ((error instanceof Error && error.message === "DUPLICATE_PAYMENT_REFERENCE") ||
      (typeof error === "object" && error !== null && "code" in error && error.code === "P2002")) {
      return NextResponse.json({ error: "That payment reference is already recorded for this school." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "INVOICE_CHANGED") {
      return NextResponse.json({ error: "This invoice changed in another session. Refresh and try again." }, { status: 409 });
    }
    throw error;
  }
}
