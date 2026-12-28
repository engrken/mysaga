import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import {
  configuredTenantManagerEmail,
  requireSchoolAdmin
} from "@/lib/auth";
import { sendPortalEmail } from "@/lib/mailer";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { createTenantInvitationToken, tenantInvitationUrl } from "@/lib/tenant-invitations";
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

const INVITATION_REQUEST_BODY_LIMIT = 2_048;
const createSchema = z.object({
  email: z.string().trim().email().max(200),
  role: z.enum(["TEACHER", "SCHOOL_ADMIN"]).default("TEACHER")
});
const revokeSchema = z.object({ invitationId: z.string().min(1).max(100) });
type SchoolSummary = { id: string; name: string };

type LimitedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readInvitationRequestBody(request: Request): Promise<LimitedJsonResult> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, INVITATION_REQUEST_BODY_LIMIT) };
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
): Promise<SchoolSummary> {
  const schools = await transaction.$queryRaw<Array<{
    id: string;
    name: string;
    isActive: boolean;
    subscriptionStatus: string;
    subscriptionExpiresAt: Date | null;
  }>>`
    SELECT "id", "name", "isActive", "subscriptionStatus", "subscriptionExpiresAt"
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
  return { id: school.id, name: school.name };
}

/**
 * All invitation reads/writes use one transaction with a revalidated actor
 * and a locked active target School. Local admins use the school-principal
 * capability; platform tenant managers are a separate cross-school exception.
 */
async function withInvitationAdminTransaction<TResult>(
  admin: SchoolAdminSession,
  schoolId: string,
  operation: (
    transaction: Prisma.TransactionClient,
    isTenantManager: boolean,
    school: SchoolSummary
  ) => Promise<TResult>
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

      const school = await lockActiveSchool(transaction, schoolId);
      return operation(transaction, true, school);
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

    const school = await lockActiveSchool(transaction, schoolId);
    return operation(transaction, false, school);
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
      { error: "This school workspace is not active for invitation management." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "SCHOOL_ADMIN_ROLE_REQUIRED") {
    return NextResponse.json(
      { error: "Only the platform administrator can appoint another school administrator." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "INVITATION_EMAIL_ALREADY_REGISTERED") {
    return NextResponse.json(
      { error: "This email already has an account in the school." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "INVITATION_NOT_PENDING") {
    return NextResponse.json(
      { error: "That invitation is no longer pending." },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}

export async function GET(_request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  try {
    const invitations = await withInvitationAdminTransaction(
      admin,
      schoolId,
      transaction => transaction.tenantInvitation.findMany({
        where: { schoolId, acceptedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        select: { id: true, invitedEmail: true, role: true, expiresAt: true, createdAt: true }
      })
    );
    return NextResponse.json(
      { invitations },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    const response = authorizationFailure(error);
    if (response) return response;
    throw error;
  }
}

export async function POST(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  const body = await readInvitationRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = createSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Enter a valid email address and invitation role." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  const throttle = await checkAuthThrottle(
    request,
    `tenant-invitation:${admin.id}`,
    5,
    undefined,
    "identity"
  );
  if (!throttle.allowed) return NextResponse.json(
    { error: "Too many invitations sent. Try again in 15 minutes." },
    { status: 429, headers: { "Cache-Control": "no-store" } }
  );

  const email = parsed.data.email.trim().toLowerCase();
  const { token, tokenHash } = createTenantInvitationToken();
  const invitationUrl = tenantInvitationUrl(token, request.url);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  try {
    const invitation = await withInvitationAdminTransaction(
      admin,
      schoolId,
      async (transaction, isTenantManager, school) => {
        if (parsed.data.role === "SCHOOL_ADMIN" && !isTenantManager) {
          throw new Error("SCHOOL_ADMIN_ROLE_REQUIRED");
        }

        // Serialize same-school invitations to the same normalized address.
        await transaction.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtext(${`tenant-invitation:${schoolId}:${email}`}))
        `;

        const existingAccounts = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "User"
          WHERE "schoolId" = ${schoolId}
            AND lower(btrim("email")) = ${email}
          FOR SHARE
        `;
        if (existingAccounts.length > 0) {
          throw new Error("INVITATION_EMAIL_ALREADY_REGISTERED");
        }

        await transaction.tenantInvitation.deleteMany({
          where: { schoolId, invitedEmail: email, acceptedAt: null }
        });
        const created = await transaction.tenantInvitation.create({
          data: {
            schoolId,
            invitedEmail: email,
            tokenHash,
            role: parsed.data.role,
            expiresAt,
            createdById: admin.id
          },
          select: { id: true, invitedEmail: true, role: true, expiresAt: true }
        });
        await transaction.auditEvent.create({
          data: {
            actorId: admin.id,
            action: `invited ${parsed.data.role === "SCHOOL_ADMIN" ? "a school administrator" : "a teacher"}`,
            entity: "school-invitation",
            entityId: created.id
          }
        });
        return { invitation: created, schoolName: school.name };
      }
    );

    let emailSent = false;
    try {
      await sendPortalEmail({
        to: email,
        subject: `Invitation to ${invitation.schoolName} on SAGA`,
        text: `You have been invited to join ${invitation.schoolName} on SAGA as ${parsed.data.role === "SCHOOL_ADMIN" ? "a school administrator" : "a teacher"}.\n\nCreate your teacher account using this invitation: ${invitationUrl}\n\nThe invitation expires in 7 days. If you did not expect this message, you can ignore it.`
      });
      emailSent = true;
    } catch (error) {
      console.error("SAGA_TENANT_INVITATION_EMAIL_FAILED", error instanceof Error ? error.message : "unknown");
    }

    return NextResponse.json({
      ok: true,
      invitation: invitation.invitation,
      emailSent,
      invitationUrl: emailSent ? undefined : invitationUrl
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = authorizationFailure(error);
    if (response) return response;
    throw error;
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  const body = await readInvitationRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = revokeSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Choose an invitation to revoke." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  try {
    await withInvitationAdminTransaction(
      admin,
      schoolId,
      async transaction => {
        const rows = await transaction.$queryRaw<Array<{
          id: string;
          acceptedAt: Date | null;
        }>>`
          SELECT "id", "acceptedAt"
          FROM "TenantInvitation"
          WHERE "id" = ${parsed.data.invitationId}
            AND "schoolId" = ${schoolId}
          FOR UPDATE
        `;
        const invitation = rows[0];
        if (!invitation || invitation.acceptedAt) {
          throw new Error("INVITATION_NOT_PENDING");
        }

        const deleted = await transaction.tenantInvitation.deleteMany({
          where: {
            id: invitation.id,
            schoolId,
            acceptedAt: null
          }
        });
        if (deleted.count !== 1) throw new Error("INVITATION_NOT_PENDING");

        await transaction.auditEvent.create({
          data: {
            actorId: admin.id,
            action: "revoked a school invitation",
            entity: "school-invitation",
            entityId: invitation.id
          }
        });
      }
    );
    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const response = authorizationFailure(error);
    if (response) return response;
    throw error;
  }
}
