import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { emailDeliveryConfigured } from "@/lib/mailer";
import { DEMO_SCHOOL_SLUG, isDemoIdentity } from "@/lib/demo-access";
import { hasTenantManagerIdentityOwner, withSchoolContextTransaction } from "@/lib/tenant-context";

const COOKIE = "fcu_portal_session";
function key() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET must contain at least 32 characters.");
  return new TextEncoder().encode(secret);
}

export async function createSession(user: { id: string; role: string; schoolId: string; emailIdentityChangedAt?: Date | null; sessionVersion: number }, managerVerified = false, demo = false) {
  const token = await new SignJWT({
    role: user.role,
    schoolId: user.schoolId,
    emailVerified: true,
    managerVerified: demo ? false : managerVerified,
    demo,
    emailIdentityChangedAt: user.emailIdentityChangedAt?.getTime() ?? null,
    sessionVersion: user.sessionVersion
  }).setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id).setIssuedAt().setExpirationTime(demo ? "45m" : "7d").sign(key());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
    path: "/", maxAge: demo ? 45 * 60 : 60 * 60 * 24 * 7
  });
}

export async function clearSession() {
  (await cookies()).set(COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}

export async function getSession() {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    const userId = typeof payload.sub === "string" ? payload.sub : "";
    const issuedAt = typeof payload.iat === "number" ? payload.iat : null;
    const tokenEmailIdentityChangedAt = payload.emailIdentityChangedAt ?? null;
    const tokenSessionVersion = typeof payload.sessionVersion === "number" &&
      Number.isSafeInteger(payload.sessionVersion) && payload.sessionVersion >= 0
      ? payload.sessionVersion
      : 0;
    if (!userId || payload.emailVerified !== true) return null;

    // The signed cookie is the narrow bootstrap selector. Resolve the full
    // principal and school record only after installing the matching tenant
    // context on the same PostgreSQL transaction.
    const schoolId = typeof payload.schoolId === "string" ? payload.schoolId : "";
    const role = payload.role === "TEACHER" || payload.role === "STUDENT" ? payload.role : null;
    if (!schoolId || !role) return null;
    const isDemo = payload.demo === true;

    const user = await withSchoolContextTransaction(schoolId, async tx => {
      const candidate = await tx.user.findFirst({
        where: {
          id: userId,
          schoolId,
          role,
          disabledAt: null
        },
        select: {
          id: true,
          role: true,
          schoolId: true,
          fullName: true,
          positionTitle: true,
          notedByName: true,
          notedByPosition: true,
          email: true,
          studentNumber: true,
          facultyId: true,
          defaultGradeSheetComponents: true,
          courseProgram: true,
          yearLevel: true,
          profileImagePath: true,
          passwordChangedAt: true,
          emailVerifiedAt: true,
          emailIdentityChangedAt: true,
          sessionVersion: true,
          tenantManagerEmail: true,
          isSchoolAdmin: true,
          school: {
            select: {
              id: true,
              slug: true,
              name: true,
              shortName: true,
              portalTitle: true,
              logoText: true,
              logoPath: true,
              departmentLogoPath: true,
              primaryColor: true,
              address: true,
              departmentName: true,
              isoHeaderConfig: true,
              privacyController: true,
              privacyContactEmail: true,
              privacyPolicyUrl: true,
              billingEmail: true,
              isActive: true,
              subscriptionStatus: true,
              subscriptionExpiresAt: true
            }
          }
        }
      });
      if (!candidate || candidate.sessionVersion !== tokenSessionVersion) return null;

      if (isDemo) {
        if (candidate.school.slug !== DEMO_SCHOOL_SLUG || !isDemoIdentity(candidate)) return null;
      } else if (candidate.school.slug === DEMO_SCHOOL_SLUG) {
        // Demo identities cannot be used with normal authenticated sessions.
        return null;
      }

      if (candidate.passwordChangedAt &&
          (!issuedAt || candidate.passwordChangedAt.getTime() >= issuedAt * 1000)) return null;
      if (!candidate.emailVerifiedAt || !candidate.school.isActive ||
          candidate.school.subscriptionStatus !== "ACTIVE" ||
          (candidate.school.subscriptionExpiresAt && candidate.school.subscriptionExpiresAt <= new Date())) {
        return null;
      }
      if (tokenEmailIdentityChangedAt !== (candidate.emailIdentityChangedAt?.getTime() ?? null)) return null;

      return candidate;
    });

    if (!user) return null;
    const {
      passwordChangedAt: _passwordChangedAt,
      emailIdentityChangedAt: _emailIdentityChangedAt,
      tenantManagerEmail: _tenantManagerEmail,
      ...sessionUser
    } = user;
    // These sensitive fields are deliberately excluded from the returned
    // session object after their values have been checked above.
    void _passwordChangedAt;
    void _emailIdentityChangedAt;
    void _tenantManagerEmail;

    // A verified tenant-manager session requires a separate platform-scope
    // uniqueness check because the configured manager identity can be linked
    // by a different school. This is intentionally not folded into ordinary
    // school-scoped RLS access and remains a separately audited exception.
    const isTenantManager = !isDemo && payload.managerVerified === true &&
      (await tenantManagerIdentity(user)) !== null;

    return {
      ...sessionUser,
      isTenantManager,
      isSchoolAdmin: !isDemo && user.role === "TEACHER" && user.isSchoolAdmin,
      isDemo,
      emailDeliveryEnabled: emailDeliveryConfigured()
    };
  } catch {
    return null;
  }
}

export async function requireRole(role: "TEACHER" | "STUDENT") {
  const user = await getSession();
  if (!user || user.role !== role) return null;
  return user;
}

export function configuredTenantManagerEmail() {
  return (process.env.SAGA_TENANT_MANAGER_EMAIL || process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
}

export async function tenantManagerIdentity(user: { role: string; email: string; tenantManagerEmail: string | null }) {
  const configured = configuredTenantManagerEmail();
  if (!configured || user.role !== "TEACHER") return null;
  if (user.tenantManagerEmail === configured) return configured;
  if (user.email.trim().toLowerCase() !== configured) return null;

  // Once a manager changes email, the configured identity belongs to that account.
  const linked = await hasTenantManagerIdentityOwner(configured);
  return linked ? null : configured;
}

export async function requireTenantManager() {
  const user = await getSession();
  if (!user || user.role !== "TEACHER" || !user.isTenantManager) return null;
  return user;
}

export async function requireSchoolAdmin(schoolId: string) {
  const user = await getSession();
  if (!user || user.role !== "TEACHER") return null;
  if (user.isTenantManager || (user.isSchoolAdmin && user.schoolId === schoolId)) return user;
  return null;
}
