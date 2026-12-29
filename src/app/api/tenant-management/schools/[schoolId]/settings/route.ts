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
const MAX_REQUEST_BYTES = 4096;

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(160),
  shortName: z.string().trim().min(1).max(24),
  portalTitle: z.string().trim().min(2).max(80),
  logoText: z.string().trim().min(1).max(8),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  privacyController: z.string().trim().max(160).nullable(),
  privacyContactEmail: z.union([z.string().trim().email().max(200), z.literal("")]).nullable(),
  privacyPolicyUrl: z.union([z.string().trim().url().max(500), z.literal("")]).nullable(),
  billingEmail: z.union([z.string().trim().email().max(200), z.literal("")]).nullable(),
});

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
    const school = await withSchoolAdminAuthorityTransaction(authorityFor(admin), schoolId, tx =>
      tx.school.findUnique({
        where: { id: schoolId },
        select: {
          id: true, name: true, shortName: true, slug: true, portalTitle: true, logoText: true,
          primaryColor: true, privacyController: true, privacyContactEmail: true,
          privacyPolicyUrl: true, billingEmail: true, plan: true, subscriptionStatus: true,
          subscriptionExpiresAt: true,
        },
      })
    );
    if (!school) return reply({ error: "School workspace not found." }, 404);
    return reply({ school });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
    }
    throw error;
  }
}

export async function PATCH(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) {
    return reply({ error: "Cross-origin school settings updates are not allowed." }, 403);
  }
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return reply({ error: "School administrator access is required." }, 403);

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return reply({ error: tooLarge ? "Settings request is too large." : "Invalid request body." }, tooLarge ? 413 : 400);
  }
  const parsed = settingsSchema.safeParse(rawBody);
  if (!parsed.success) return reply({ error: "Review the school name, branding, and contact details." }, 400);

  const input = parsed.data;
  const name = input.name.replace(/\s+/g, " ");
  const shortName = input.shortName.replace(/\s+/g, " ");
  try {
    const outcome = await withSchoolAdminAuthorityTransaction(authorityFor(admin), schoolId, async tx => {
      // Serialize identical normalized school-name changes before rechecking.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${name.toLowerCase()}))::text`;
      const duplicate = await tx.school.findFirst({
        where: { id: { not: schoolId }, name: { equals: name, mode: "insensitive" } },
        select: { id: true },
      });
      if (duplicate) return { conflict: true as const };

      const updated = await tx.school.update({
        where: { id: schoolId },
        data: {
          name, shortName, portalTitle: input.portalTitle.trim(), logoText: input.logoText.trim(),
          primaryColor: input.primaryColor.toLowerCase(),
          privacyController: input.privacyController?.trim() || null,
          privacyContactEmail: input.privacyContactEmail?.trim().toLowerCase() || null,
          privacyPolicyUrl: input.privacyPolicyUrl?.trim() || null,
          billingEmail: input.billingEmail?.trim().toLowerCase() || null,
        },
        select: {
          id: true, name: true, shortName: true, slug: true, portalTitle: true, logoText: true,
          primaryColor: true, privacyController: true, privacyContactEmail: true,
          privacyPolicyUrl: true, billingEmail: true, updatedAt: true,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorId: admin.id,
          action: "updated school workspace profile and privacy contacts",
          entity: "school",
          entityId: schoolId,
        },
      });
      return { conflict: false as const, school: updated };
    });
    if (outcome.conflict) return reply({ error: "Another school already uses this name." }, 409);
    return reply({ ok: true, school: outcome.school });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
    }
    throw error;
  }
}
