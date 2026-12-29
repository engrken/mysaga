import { NextResponse } from "next/server";
import { z } from "zod";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolAdminAuthorityTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { sendPortalEmail } from "@/lib/mailer";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { createTenantInvitationToken, tenantInvitationUrl } from "@/lib/tenant-invitations";

type Context = { params: Promise<{ schoolId: string }> };
const createSchema = z.object({
  email: z.string().trim().email().max(200),
  role: z.enum(["TEACHER", "SCHOOL_ADMIN"]).default("TEACHER")
});

export async function GET(_request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json({ error: "School administrator access is required." }, { status: 403 });
  let invitations: Awaited<ReturnType<typeof withSchoolAdminAuthorityTransaction>> | null;
  try {
    invitations = await withSchoolAdminAuthorityTransaction({
    id: admin.id,
    schoolId: admin.schoolId,
    role: admin.role,
    sessionVersion: admin.sessionVersion,
    isDemo: admin.isDemo,
    email: admin.email,
    isTenantManager: admin.isTenantManager,
    configuredTenantManagerEmail: configuredTenantManagerEmail()
  }, schoolId, tx =>
      tx.tenantInvitation.findMany({
        where: { schoolId, acceptedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        select: { id: true, invitedEmail: true, role: true, expiresAt: true, createdAt: true }
      })
    );
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school administrator session is no longer valid. Sign in again." }, { status: 401 });
    throw cause;
  }
  return NextResponse.json({ invitations }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin invitation creation is not allowed." }, { status: 403 });
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json({ error: "School administrator access is required." }, { status: 403 });
  const throttle = await checkAuthThrottle(request, `tenant-invitation:${admin.id}`, 5, undefined, "identity");
  if (!throttle.allowed) return NextResponse.json({ error: "Too many invitations sent. Try again in 15 minutes." }, { status: 429 });
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 4096);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The invitation request is too large." : "Enter a valid email address and invitation role." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = createSchema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address and invitation role." }, { status: 400 });
  if (parsed.data.role === "SCHOOL_ADMIN" && !admin.isTenantManager) {
    return NextResponse.json({ error: "Only the platform administrator can appoint another school administrator." }, { status: 403 });
  }
  const email = parsed.data.email.toLowerCase();
  const { token, tokenHash } = createTenantInvitationToken();
  const invitationUrl = tenantInvitationUrl(token, request.url);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  let result:
    | { kind: "not-found" }
    | { kind: "account-exists" }
    | { kind: "created"; school: { id: string; name: string }; invitation: { id: string; invitedEmail: string; role: string; expiresAt: Date } };
  try {
    result = await withSchoolAdminAuthorityTransaction({
    id: admin.id,
    schoolId: admin.schoolId,
    role: admin.role,
    sessionVersion: admin.sessionVersion,
    isDemo: admin.isDemo,
    email: admin.email,
    isTenantManager: admin.isTenantManager,
    configuredTenantManagerEmail: configuredTenantManagerEmail()
  }, schoolId, async tx => {
      const school = await tx.school.findUnique({ where: { id: schoolId }, select: { id: true, name: true } });
      if (!school) return { kind: "not-found" as const };
      const existingAccount = await tx.user.findFirst({
        where: { schoolId, email: { equals: email, mode: "insensitive" } },
        select: { id: true }
      });
      if (existingAccount) return { kind: "account-exists" as const };

      await tx.tenantInvitation.deleteMany({
        where: { schoolId, invitedEmail: email, acceptedAt: null }
      });
      const invitation = await tx.tenantInvitation.create({
        data: {
          schoolId, invitedEmail: email, tokenHash, role: parsed.data.role,
          expiresAt, createdById: admin.id
        },
        select: { id: true, invitedEmail: true, role: true, expiresAt: true }
      });
      await tx.auditEvent.create({
        data: { actorId: admin.id, action: `invited ${parsed.data.role === "SCHOOL_ADMIN" ? "a school administrator" : "a teacher"}`, entity: "school-invitation", entityId: invitation.id }
      });
      return { kind: "created" as const, school, invitation };
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school administrator session is no longer valid. Sign in again." }, { status: 401 });
    throw cause;
  }
  if (result.kind === "not-found") return NextResponse.json({ error: "School workspace not found." }, { status: 404 });
  if (result.kind === "account-exists") return NextResponse.json({ error: "This email already has an account in the school." }, { status: 409 });
  const { school, invitation } = result;
  let emailSent = false;
  try {
    await sendPortalEmail({
      to: email,
      subject: `Invitation to ${school.name} on SAGA`,
      text: `You have been invited to join ${school.name} on SAGA as ${parsed.data.role === "SCHOOL_ADMIN" ? "a school administrator" : "a teacher"}.\n\nCreate your teacher account using this invitation: ${invitationUrl}\n\nThe invitation expires in 7 days. If you did not expect this message, you can ignore it.`
    });
    emailSent = true;
  } catch (error) {
    console.error("SAGA_TENANT_INVITATION_EMAIL_FAILED", error instanceof Error ? error.message : "unknown");
  }
  return NextResponse.json({
    ok: true, invitation, emailSent,
    invitationUrl: emailSent ? undefined : invitationUrl
  }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

const revokeSchema = z.object({ invitationId: z.string().min(1).max(100) });

export async function DELETE(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin invitation revocation is not allowed." }, { status: 403 });
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json({ error: "School administrator access is required." }, { status: 403 });
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 2048);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The invitation revocation request is too large." : "Choose an invitation to revoke." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = revokeSchema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Choose an invitation to revoke." }, { status: 400 });
  try {
    const revoked = await withSchoolAdminAuthorityTransaction({
    id: admin.id,
    schoolId: admin.schoolId,
    role: admin.role,
    sessionVersion: admin.sessionVersion,
    isDemo: admin.isDemo,
    email: admin.email,
    isTenantManager: admin.isTenantManager,
    configuredTenantManagerEmail: configuredTenantManagerEmail()
  }, schoolId, async tx => {
      const result = await tx.tenantInvitation.deleteMany({
        where: { id: parsed.data.invitationId, schoolId, acceptedAt: null }
      });
      if (!result.count) return false;
      await tx.auditEvent.create({
        data: { actorId: admin.id, action: "revoked a school invitation", entity: "school-invitation", entityId: parsed.data.invitationId }
      });
      return true;
    });
    if (!revoked) return NextResponse.json({ error: "That invitation is no longer pending." }, { status: 404 });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school administrator session is no longer valid. Sign in again." }, { status: 401 });
    throw cause;
  }
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
