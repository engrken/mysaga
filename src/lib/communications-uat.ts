export type CommunicationsUatUser = {
  id: string;
  schoolId: string;
  role: string;
  isDemo?: boolean;
};

function configuredIds(value: string | undefined) {
  return new Set((value ?? "").split(",").map(item => item.trim()).filter(Boolean));
}

/**
 * Communications UAT is default-off. On Vercel it can only be enabled in the
 * Production environment, never in Preview or Development deployments.
 */
export function isCommunicationsUatFeatureEnabled() {
  if (process.env.SAGA_COMMUNICATIONS_UAT_ENABLED !== "true") return false;
  if (process.env.VERCEL === "1" && process.env.VERCEL_ENV !== "production") return false;

  const schoolIds = configuredIds(process.env.SAGA_COMMUNICATIONS_UAT_SCHOOL_IDS);
  const userIds = configuredIds(process.env.SAGA_COMMUNICATIONS_UAT_USER_IDS);
  return schoolIds.size > 0 && userIds.size > 0;
}

/** Returns the configured cohort IDs only while UAT is active; consumers must still enforce role and school. */
export function getCommunicationsUatUserIds() {
  if (!isCommunicationsUatFeatureEnabled()) return [];
  return [...configuredIds(process.env.SAGA_COMMUNICATIONS_UAT_USER_IDS)];
}

/** Exact school + account allowlisting; demo and non-academic roles are never included. */
export function isCommunicationsUatEnabledForUser(user: CommunicationsUatUser | null | undefined) {
  if (
    !isCommunicationsUatFeatureEnabled() ||
    !user ||
    user.isDemo ||
    (user.role !== "TEACHER" && user.role !== "STUDENT")
  ) return false;

  return configuredIds(process.env.SAGA_COMMUNICATIONS_UAT_SCHOOL_IDS).has(user.schoolId) &&
    configuredIds(process.env.SAGA_COMMUNICATIONS_UAT_USER_IDS).has(user.id);
}
