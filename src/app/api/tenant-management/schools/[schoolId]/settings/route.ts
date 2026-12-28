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
const SETTINGS_REQUEST_BODY_LIMIT = 2_048;

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(160),
  shortName: z.string().trim().min(1).max(24),
  portalTitle: z.string().trim().min(2).max(80),
  logoText: z.string().trim().min(1).max(8),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  privacyController: z.string().trim().max(160).nullable(),
  privacyContactEmail: z.union([z.string().trim().email().max(200), z.literal("")]).nullable(),
  privacyPolicyUrl: z.union([z.string().trim().url().max(500), z.literal("")]).nullable(),
  billingEmail: z.union([z.string().trim().email().max(200), z.literal("")]).nullable()
});

type LimitedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readSettingsRequestBody(request: Request): Promise<LimitedJsonResult> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, SETTINGS_REQUEST_BODY_LIMIT) };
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

/**
 * Lock the target school for the duration of profile reads/writes. Local
 * admins also pass the principal helper's active-subscription checks. A
 * platform tenant manager may edit profile metadata for an inactive school,
 * matching the existing global management behavior.
 */
async function lockSchoolForSettings(
  transaction: Prisma.TransactionClient,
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

/**
 * Local school admins use the school-principal capability. Tenant managers
 * remain a separate cross-school path and must re-prove the configured,
 * linked manager identity inside the active transaction.
 */
async function withSchoolSettingsAdminTransaction<TResult>(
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

      await lockSchoolForSettings(transaction, schoolId);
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

    await lockSchoolForSettings(transaction, schoolId);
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
  if (error instanceof Error && error.message === "SCHOOL_NAME_ALREADY_EXISTS") {
    return NextResponse.json(
      { error: "Another school already uses this name." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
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
    const school = await withSchoolSettingsAdminTransaction(
      admin,
      schoolId,
      transaction => transaction.school.findUnique({
        where: { id: schoolId },
        select: {
          id: true,
          name: true,
          shortName: true,
          slug: true,
          portalTitle: true,
          logoText: true,
          primaryColor: true,
          privacyController: true,
          privacyContactEmail: true,
          privacyPolicyUrl: true,
          billingEmail: true,
          plan: true,
          subscriptionStatus: true,
          subscriptionExpiresAt: true
        }
      })
    );
    if (!school) return NextResponse.json(
      { error: "School workspace not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
    return NextResponse.json(
      { school },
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

  const body = await readSettingsRequestBody(request);
  if (!body.ok) return body.response;
  const parsed = settingsSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Review the school name, branding, and contact details." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  const input = parsed.data;
  const name = input.name.replace(/\s+/g, " ");
  const shortName = input.shortName.replace(/\s+/g, " ");

  try {
    const school = await withSchoolSettingsAdminTransaction(
      admin,
      schoolId,
      async transaction => {
        // Share the exact normalized name lock used by new-school registration
        // so a rename cannot race a simultaneous workspace creation.
        await transaction.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtext(${name.toLowerCase()}))::text
        `;

        const duplicate = await transaction.school.findFirst({
          where: {
            id: { not: schoolId },
            name: { equals: name, mode: "insensitive" }
          },
          select: { id: true }
        });
        if (duplicate) throw new Error("SCHOOL_NAME_ALREADY_EXISTS");

        const updated = await transaction.school.update({
          where: { id: schoolId },
          data: {
            name,
            shortName,
            portalTitle: input.portalTitle.trim(),
            logoText: input.logoText.trim(),
            primaryColor: input.primaryColor.toLowerCase(),
            privacyController: input.privacyController?.trim() || null,
            privacyContactEmail: input.privacyContactEmail?.trim().toLowerCase() || null,
            privacyPolicyUrl: input.privacyPolicyUrl?.trim() || null,
            billingEmail: input.billingEmail?.trim().toLowerCase() || null
          },
          select: {
            id: true,
            name: true,
            shortName: true,
            slug: true,
            portalTitle: true,
            logoText: true,
            primaryColor: true,
            privacyController: true,
            privacyContactEmail: true,
            privacyPolicyUrl: true,
            billingEmail: true,
            updatedAt: true
          }
        });
        await transaction.auditEvent.create({
          data: {
            actorId: admin.id,
            action: "updated school workspace profile and privacy contacts",
            entity: "school",
            entityId: schoolId
          }
        });
        return updated;
      }
    );
    return NextResponse.json(
      { ok: true, school },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    const response = authorizationFailure(error);
    if (response) return response;
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json(
        { error: "Another school already uses this name." },
        { status: 409, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw error;
  }
}
