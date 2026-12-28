
const TENANT_SCHOOL_REQUEST_BODY_LIMIT = 2_048;

type LimitedTenantSchoolBody =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readTenantSchoolRequestBody(request: Request): Promise<LimitedTenantSchoolBody> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, TENANT_SCHOOL_REQUEST_BODY_LIMIT) };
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

function tenantSchoolErrorResponse(error: unknown): NextResponse | null {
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
  if (error instanceof Error && error.message === "DUPLICATE_SCHOOL_NAME") {
    return NextResponse.json(
      { error: "A school with this name already exists." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "SELF_SUSPEND_NOT_ALLOWED") {
    return NextResponse.json(
      { error: "The tenant manager’s own school workspace cannot be suspended from this account." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "DUPLICATE_PAYMENT_REFERENCE") {
    return NextResponse.json(
      { error: "A payment with this reference is already recorded for this school. Check its payment history before retrying." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
    return NextResponse.json(
      { error: "A payment or school reference already exists. Review the workspace and payment history before retrying." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}

import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireTenantManager } from "@/lib/auth";
import { InvalidRequestBodyError, RequestBodyTooLargeError, readJsonBodyLimited } from "@/lib/request-body";
import { TenantManagerContextError, withTenantManagerContextTransaction } from "@/lib/tenant-context";
import { normalizePositivePhpAmount } from "@/lib/money";
import { isTenantBillingMaintenanceEnabled, TENANT_BILLING_MAINTENANCE_MESSAGE } from "@/lib/tenant-billing-maintenance";
import { sendPortalEmail } from "@/lib/mailer";
import { createTenantInvitationToken, tenantInvitationUrl } from "@/lib/tenant-invitations";
import { checkAuthThrottle } from "@/lib/rate-limit";

// Keep the dashboard lightweight as schools and class rosters grow. Do not
// download every Subject just to calculate the number of enrollments.
export async function GET() {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json(
    { error: "Tenant manager access is not enabled for this account." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );

  try {
    const result = await withTenantManagerContextTransaction(
      { id: manager.id, email: manager.email, schoolId: manager.schoolId },
      configuredTenantManagerEmail(),
      async transaction => {
  const [schools, enrollmentCounts, accountCounts, verifiedCounts, classCounts, paymentTotals] = await Promise.all([
    transaction.school.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true, name: true, shortName: true, slug: true,
        plan: true, isActive: true, subscriptionStatus: true,
        subscriptionExpiresAt: true, createdAt: true, updatedAt: true,
        portalTitle: true, logoText: true, primaryColor: true,
        privacyController: true, privacyContactEmail: true, privacyPolicyUrl: true, billingEmail: true,
        _count: { select: { subjects: true, users: true, studentDirectory: true } },
        users: {
          where: { role: "TEACHER" },
          orderBy: { createdAt: "desc" },
          take: 8,
          select: { id: true, fullName: true, email: true, emailVerifiedAt: true, createdAt: true, isSchoolAdmin: true }
        },
        tenantPayments: { orderBy: { paidAt: "desc" }, take: 5 }
      }
    }),
    transaction.$queryRaw<Array<{ schoolId: string; studentSeats: bigint }>>`
      SELECT s."schoolId" AS "schoolId", COUNT(e."id") AS "studentSeats"
      FROM "Subject" s
      LEFT JOIN "Enrollment" e ON e."subjectId" = s."id"
      GROUP BY s."schoolId"
    `,
    transaction.user.groupBy({ by: ["schoolId", "role"], _count: { _all: true } }),
    transaction.user.groupBy({
      by: ["schoolId", "role"],
      where: { emailVerifiedAt: { not: null } },
      _count: { _all: true }
    }),
    transaction.subject.groupBy({ by: ["schoolId", "isPublished"], _count: { _all: true } }),
    transaction.tenantPayment.groupBy({
      by: ["schoolId"],
      _sum: { amount: true },
      _count: { _all: true }
    })
  ]);

  const seats = new Map(enrollmentCounts.map(entry => [entry.schoolId, Number(entry.studentSeats)]));
  const accounts = new Map(accountCounts.map(entry => [`${entry.schoolId}:${entry.role}`, entry._count._all]));
  const verified = new Map(verifiedCounts.map(entry => [`${entry.schoolId}:${entry.role}`, entry._count._all]));
  const visible = new Map(classCounts.filter(entry => entry.isPublished).map(entry => [entry.schoolId, entry._count._all]));
  const payments = new Map(paymentTotals.map(entry => [entry.schoolId, entry]));

  const data = schools.map(school => {
    const payment = payments.get(school.id);
    return {
      ...school,
      studentSeats: seats.get(school.id) ?? 0,
      classCount: school._count.subjects,
      publishedClasses: visible.get(school.id) ?? 0,
      directoryCount: school._count.studentDirectory,
      teacherCount: accounts.get(`${school.id}:TEACHER`) ?? 0,
      verifiedTeacherCount: verified.get(`${school.id}:TEACHER`) ?? 0,
      studentCount: accounts.get(`${school.id}:STUDENT`) ?? 0,
      verifiedStudentCount: verified.get(`${school.id}:STUDENT`) ?? 0,
      totalPayments: payment?._sum.amount?.toFixed(2) ?? "0.00",
      paymentCount: payment?._count._all ?? 0,
      tenantPayments: school.tenantPayments.map(entry => ({ ...entry, amount: entry.amount.toFixed(2) })),
      _count: undefined
    };
  });
      return { schools: data };
      }
    );
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const response = tenantSchoolErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

const createSchema = z.object({
  name: z.string().trim().min(2).max(160),
  shortName: z.string().trim().min(1).max(24),
  billingEmail: z.string().trim().email().max(200).optional().or(z.literal("")),
  adminEmail: z.string().trim().email().max(200)
});

export async function POST(request: Request) {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json(
    { error: "Tenant manager access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
  const throttle = await checkAuthThrottle(
    request,
    `tenant-workspace-create:${manager.id}`,
    5,
    undefined,
    "identity"
  );
  if (!throttle.allowed) return NextResponse.json(
    { error: "Too many workspaces created. Try again in 15 minutes." },
    { status: 429, headers: { "Cache-Control": "no-store" } }
  );

  const body = await readTenantSchoolRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = createSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Enter a school name, short name, and valid initial administrator email." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
  const { name, shortName, adminEmail, billingEmail } = parsed.data;
  const normalizedName = name.replace(/\s+/g, " ");
  const normalizedShortName = shortName.replace(/\s+/g, " ").toUpperCase();
  const email = adminEmail.trim().toLowerCase();

  const slugBase = normalizedName.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "school";
  const token = createTenantInvitationToken();
  const inviteUrl = tenantInvitationUrl(token.token, request.url);
  const inviteId = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  try {
    const school = await withTenantManagerContextTransaction(
      { id: manager.id, email: manager.email, schoolId: manager.schoolId },
      configuredTenantManagerEmail(),
      async transaction => {
        // This advisory key matches profile renames and serializes concurrent
        // school creation with the same normalized workspace name.
        await transaction.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtext(${normalizedName.toLowerCase()}))::text
        `;
        const existing = await transaction.school.findFirst({
          where: { name: { equals: normalizedName, mode: "insensitive" } },
          select: { id: true }
        });
        if (existing) throw new Error("DUPLICATE_SCHOOL_NAME");

        let slug = slugBase;
        for (
          let suffix = 2;
          await transaction.school.findUnique({ where: { slug }, select: { id: true } });
          suffix += 1
        ) {
          slug = `${slugBase.slice(0, 42)}-${suffix}`;
        }

        const created = await transaction.school.create({
          data: {
            name: normalizedName,
            shortName: normalizedShortName,
            slug,
            portalTitle: `${normalizedShortName} Portal`,
            logoText: normalizedShortName.slice(0, 1),
            billingEmail: billingEmail?.trim().toLowerCase() || email
          },
          select: { id: true, name: true, shortName: true, slug: true, billingEmail: true }
        });
        await transaction.tenantInvitation.create({
          data: {
            id: inviteId,
            schoolId: created.id,
            invitedEmail: email,
            tokenHash: token.tokenHash,
            role: "SCHOOL_ADMIN",
            expiresAt,
            createdById: manager.id
          }
        });
        await transaction.auditEvent.create({
          data: {
            actorId: manager.id,
            action: "created school workspace and invited its initial administrator",
            entity: "school",
            entityId: created.id
          }
        });
        return created;
      }
    );

    let emailSent = false;
    try {
      await sendPortalEmail({
        to: email,
        subject: `Set up ${school.name} on SAGA`,
        text: `You have been invited to administer ${school.name} on SAGA.\n\nCreate your teacher account using this invitation: ${inviteUrl}\n\nThe invitation expires in 7 days. If you did not expect this message, you can ignore it.`
      });
      emailSent = true;
    } catch (error) {
      console.error("SAGA_TENANT_ADMIN_INVITATION_EMAIL_FAILED", error instanceof Error ? error.message : "unknown");
    }
    return NextResponse.json({
      ok: true,
      school,
      emailSent,
      invitationUrl: emailSent ? undefined : inviteUrl
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = tenantSchoolErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

const updateSchema = z.object({
  schoolId: z.string().min(1),
  plan: z.enum(["FREE", "PREMIUM", "ENTERPRISE"]),
  subscriptionStatus: z.enum(["ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"]),
  subscriptionExpiresAt: z.string().nullable().optional(),
  payment: z.object({
    amount: z.string().trim().refine(value => normalizePositivePhpAmount(value) !== null, "Enter a positive PHP amount up to 10,000,000.00 with no more than two decimal places.").optional(),
    method: z.string().trim().min(2).max(40).optional(),
    reference: z.string().trim().max(120).optional(),
    paidAt: z.string().optional(),
    coverageFrom: z.string().optional(),
    coverageTo: z.string().optional(),
    note: z.string().trim().max(500).optional()
  }).optional()
});

export async function PATCH(request: Request) {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json(
    { error: "Tenant manager access is not enabled for this account." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
  if (isTenantBillingMaintenanceEnabled()) return NextResponse.json(
    { error: TENANT_BILLING_MAINTENANCE_MESSAGE },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } }
  );

  const body = await readTenantSchoolRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = updateSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Check the selected plan, activation status, expiry date, and payment details." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  const { schoolId, plan, subscriptionStatus, subscriptionExpiresAt, payment } = parsed.data;
  const normalizedPaymentAmount = payment?.amount ? normalizePositivePhpAmount(payment.amount) : null;
  if (payment && (!normalizedPaymentAmount || !payment.method)) return NextResponse.json(
    { error: "A payment record needs a valid amount and payment method." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
  const expiry = subscriptionExpiresAt ? new Date(subscriptionExpiresAt) : null;
  if (subscriptionExpiresAt && (
    !/^\d{4}-\d{2}-\d{2}$/.test(subscriptionExpiresAt) ||
    !expiry ||
    Number.isNaN(expiry.getTime()) ||
    expiry.toISOString().slice(0, 10) !== subscriptionExpiresAt
  )) {
    return NextResponse.json(
      { error: "Choose a valid subscription expiry date." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const now = new Date();
  try {
    const savedSchool = await withTenantManagerContextTransaction(
      { id: manager.id, email: manager.email, schoolId: manager.schoolId },
      configuredTenantManagerEmail(),
      async transaction => {
        const schools = await transaction.$queryRaw<Array<{
          id: string;
          name: string;
          plan: string;
          isActive: boolean;
          subscriptionStatus: string;
          subscriptionExpiresAt: Date | null;
        }>>`
          SELECT "id", "name", "plan", "isActive", "subscriptionStatus", "subscriptionExpiresAt"
          FROM "School"
          WHERE "id" = ${schoolId}
          FOR UPDATE
        `;
        const school = schools[0];
        if (!school) throw new Error("SCHOOL_NOT_FOUND");
        if (school.id === manager.schoolId && subscriptionStatus !== "ACTIVE") {
          throw new Error("SELF_SUSPEND_NOT_ALLOWED");
        }

        if (payment?.amount && payment.reference) {
          const reference = payment.reference.trim();
          await transaction.$queryRaw`
            SELECT pg_advisory_xact_lock(hashtext(${`tenant-payment:${schoolId}:${reference}`}))
          `;
          const previous = await transaction.tenantPayment.findFirst({
            where: { schoolId, reference },
            select: { id: true }
          });
          if (previous) throw new Error("DUPLICATE_PAYMENT_REFERENCE");
        }

        const updated = await transaction.school.update({
          where: { id: schoolId },
          data: {
            plan,
            subscriptionStatus,
            isActive: subscriptionStatus === "ACTIVE",
            subscriptionExpiresAt: expiry
          },
          select: {
            id: true,
            plan: true,
            subscriptionStatus: true,
            isActive: true,
            subscriptionExpiresAt: true,
            updatedAt: true
          }
        });

        if (payment?.amount && payment.method) {
          await transaction.tenantPayment.create({
            data: {
              schoolId,
              amount: new Prisma.Decimal(normalizedPaymentAmount!),
              method: payment.method,
              reference: payment.reference?.trim() || null,
              paidAt: payment.paidAt ? new Date(payment.paidAt) : now,
              coverageFrom: payment.coverageFrom ? new Date(payment.coverageFrom) : null,
              coverageTo: payment.coverageTo ? new Date(payment.coverageTo) : null,
              note: payment.note || null,
              recordedBy: manager.email
            }
          });
        }

        await transaction.auditEvent.create({
          data: {
            actorId: manager.id,
            action: `updated SAGA tenant: plan ${school.plan} → ${plan}; status ${school.subscriptionStatus} → ${subscriptionStatus}${normalizedPaymentAmount ? `; payment recorded PHP ${normalizedPaymentAmount}` : ""}`,
            entity: "school",
            entityId: schoolId
          }
        });
        return updated;
      }
    );
    return NextResponse.json(
      { ok: true, school: savedSchool },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    const response = tenantSchoolErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
