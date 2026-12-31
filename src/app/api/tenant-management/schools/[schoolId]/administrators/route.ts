import { NextResponse } from "next/server";
import { z } from "zod";
import { configuredTenantManagerEmail, requireTenantManager } from "@/lib/auth";
import { TenantManagerPrincipalContextError, withTenantManagerPrincipalContextTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";

type Context = { params: Promise<{ schoolId: string }> };
const schema = z.object({ userId: z.string().min(1).max(100), isSchoolAdmin: z.boolean() });

export async function PATCH(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin administrator changes are not allowed." }, { status: 403 });
  const manager = await requireTenantManager();
  if (!manager) return NextResponse.json({ error: "Platform administrator access is required." }, { status: 403 });
  const { schoolId } = await params;
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 2048);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The administrator request is too large." : "Choose a teacher and administrator access setting." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Choose a teacher and administrator access setting." }, { status: 400 });
  const configuredManagerEmail = configuredTenantManagerEmail();
  let changed: "LAST_ADMIN" | "CHANGED" | "UPDATED" | "NOT_FOUND" | "PLATFORM_ADMIN" | "ALREADY_SET";
  try {
    changed = await withTenantManagerPrincipalContextTransaction({
      id: manager.id,
      schoolId: manager.schoolId,
      email: manager.email,
      sessionVersion: manager.sessionVersion,
      configuredEmail: configuredManagerEmail
    }, async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${schoolId}))::text`;
      const teacher = await tx.user.findFirst({
        where: { id: parsed.data.userId, schoolId, role: "TEACHER" },
        select: { id: true, isSchoolAdmin: true, email: true, tenantManagerEmail: true, role: true, sessionVersion: true }
      });
      if (!teacher) return "NOT_FOUND" as const;
      // Never let the tenant-admin screen modify the configured platform identity.
      if (teacher.tenantManagerEmail === configuredManagerEmail ||
          teacher.email.trim().toLowerCase() === configuredManagerEmail) {
        return "PLATFORM_ADMIN" as const;
      }
      if (teacher.isSchoolAdmin === parsed.data.isSchoolAdmin) return "ALREADY_SET" as const;
      if (!parsed.data.isSchoolAdmin) {
        const adminCount = await tx.user.count({ where: { schoolId, role: "TEACHER", isSchoolAdmin: true } });
        if (adminCount <= 1) return "LAST_ADMIN" as const;
      }
      const updated = await tx.user.updateMany({
        where: {
          id: teacher.id, schoolId, role: "TEACHER",
          isSchoolAdmin: teacher.isSchoolAdmin, sessionVersion: teacher.sessionVersion
        },
        data: {
          isSchoolAdmin: parsed.data.isSchoolAdmin,
          sessionVersion: { increment: 1 }
        }
      });
      if (updated.count !== 1) return "CHANGED" as const;
      await tx.auditEvent.create({
        data: {
          actorId: manager.id,
          action: `${parsed.data.isSchoolAdmin ? "appointed" : "removed"} a school administrator`,
          entity: "user", entityId: teacher.id
        }
      });
      return "UPDATED" as const;
    });
  } catch (cause) {
    if (cause instanceof TenantManagerPrincipalContextError) {
      return NextResponse.json({ error: "Your platform administrator session is no longer valid. Sign in again." }, { status: 401 });
    }
    throw cause;
  }
  if (changed === "NOT_FOUND") return NextResponse.json({ error: "Teacher account not found in this school." }, { status: 404 });
  if (changed === "PLATFORM_ADMIN") return NextResponse.json({ error: "Platform administrator access is managed separately." }, { status: 409 });
  if (changed === "ALREADY_SET") return NextResponse.json({ ok: true, isSchoolAdmin: parsed.data.isSchoolAdmin });
  if (changed === "LAST_ADMIN") {
    return NextResponse.json({ error: "Appoint another school administrator before removing the last one." }, { status: 409 });
  }
  if (changed !== "UPDATED") {
    return NextResponse.json({ error: "This account changed in another session. Refresh and retry." }, { status: 409 });
  }
  return NextResponse.json({ ok: true, isSchoolAdmin: parsed.data.isSchoolAdmin }, { headers: { "Cache-Control": "no-store" } });
}
