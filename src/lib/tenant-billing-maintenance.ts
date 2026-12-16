/**
 * Emergency cutover gate for tenant billing only.
 * Set TENANT_BILLING_MAINTENANCE=true before the first Decimal schema cutover release.
 * Academic, classroom, LMS and authentication workflows do not read this flag.
 */
export const TENANT_BILLING_MAINTENANCE_MESSAGE =
  "Tenant billing is temporarily unavailable during scheduled maintenance. School learning and classroom features remain available.";

export function isTenantBillingMaintenanceEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const value = env.TENANT_BILLING_MAINTENANCE?.trim().toLowerCase();
  return value === "1" || value === "true";
}
