import { NextResponse } from "next/server";
import { z } from "zod";
import { configuredTenantManagerEmail, requireTenantManager } from "@/lib/auth";
import { InvalidRequestBodyError, RequestBodyTooLargeError, readJsonBodyLimited } from "@/lib/request-body";
import { prisma } from "@/lib/prisma";

type Context = { params: Promise<{ schoolId: string }> };
const ADMINISTRATOR_REQUEST_BODY_LIMIT = 2_048;
const schema = z.object({ userId: z.string().min(1).max(100), isSchoolAdmin: z.boolean() });

export async function PATCH(request: Request, { params }: Context) {
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json(
    { error: "Platform administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );

  const { schoolId } = await params;
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, ADMINISTRATOR_REQUEST_BODY_LIMIT);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json(
        { error: "Request body exceeds the 2 KiB limit." },
        { status: 413, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (error instanceof InvalidRequestBodyError) {
      return NextResponse.json(
        { error: "Choose a teacher and administrator access setting." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw error;
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json(
    { error: "Choose a teacher and administrator access setting." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );

  const changed = await prisma.$transaction(async tx => {
    // Serialize every appointment/removal for this school before counting admins.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${schoolId}))::text`;

    // Re-read and lock the exact teacher in the same transaction as the
    // privilege change. Do not base a privilege mutation on a stale preflight.
    const rows = await tx.$queryRaw<Array<{
      id: string;
      isSchoolAdmin: boolean;
      email: string;
      tenantManagerEmail: string | null;
    }>>`
      SELECT "id", "isSchoolAdmin", "email", "tenantManagerEmail"
      FROM "User"
      WHERE "id" = ${parsed.data.userId}
        AND "schoolId" = ${schoolId}
        AND "role" = 'TEACHER'
      FOR UPDATE
    `;
    const teacher = rows[0];
    if (!teacher) return "NOT_FOUND" as const;

    // Keep the platform identity out of ordinary school-admin assignment.
    // Mirror tenantManagerIdentity() against the locked row and the same
    // transaction so email/identity changes cannot race the privilege write.
    const configuredEmail = configuredTenantManagerEmail();
    const explicitlyLinkedManager = Boolean(configuredEmail) &&
      teacher.tenantManagerEmail?.trim().toLowerCase() === configuredEmail;
    let fallbackManager = false;
    if (configuredEmail && !explicitlyLinkedManager &&
        teacher.email.trim().toLowerCase() === configuredEmail) {
      const anotherLinkedManager = await tx.user.findFirst({
        where: {
          id: { not: teacher.id },
          tenantManagerEmail: configuredEmail
        },
        select: { id: true }
      });
      fallbackManager = !anotherLinkedManager;
    }
    if (explicitlyLinkedManager || fallbackManager) return "TENANT_MANAGER" as const;

    if (teacher.isSchoolAdmin === parsed.data.isSchoolAdmin) return "UNCHANGED" as const;

    if (!parsed.data.isSchoolAdmin) {
      const adminCount = await tx.user.count({
        where: { schoolId, role: "TEACHER", isSchoolAdmin: true }
      });
      if (adminCount <= 1) return "LAST_ADMIN" as const;
    }

    const updated = await tx.user.updateMany({
      where: {
        id: teacher.id,
        schoolId,
        role: "TEACHER",
        isSchoolAdmin: teacher.isSchoolAdmin,
        email: teacher.email,
        tenantManagerEmail: teacher.tenantManagerEmail
      },
      data: { isSchoolAdmin: parsed.data.isSchoolAdmin }
    });
    if (updated.count !== 1) return "CHANGED" as const;

    await tx.auditEvent.create({
      data: {
        actorId: manager.id,
        action: `${parsed.data.isSchoolAdmin ? "appointed" : "removed"} a school administrator`,
        entity: "user",
        entityId: teacher.id
      }
    });
    return "UPDATED" as const;
  });

  if (changed === "NOT_FOUND") {
    return NextResponse.json({ error: "Teacher account not found in this school." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (changed === "TENANT_MANAGER") {
    return NextResponse.json({ error: "Platform administrator access is managed separately." }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }
  if (changed === "LAST_ADMIN") {
    return NextResponse.json({ error: "Appoint another school administrator before removing the last one." }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }
  if (changed === "UNCHANGED") {
    return NextResponse.json({ ok: true, isSchoolAdmin: parsed.data.isSchoolAdmin }, { headers: { "Cache-Control": "no-store" } });
  }
  if (changed !== "UPDATED") {
    return NextResponse.json({ error: "This account changed in another session. Refresh and retry." }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ ok: true, isSchoolAdmin: parsed.data.isSchoolAdmin }, { headers: { "Cache-Control": "no-store" } });
}
