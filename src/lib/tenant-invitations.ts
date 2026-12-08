import { createHash, randomBytes } from "node:crypto";
import { portalAppUrl } from "@/lib/portal-links";

export function createTenantInvitationToken() {
  const token = randomBytes(32).toString("hex");
  return { token, tokenHash: tenantInvitationDigest(token) };
}

export function tenantInvitationDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function tenantInvitationUrl(token: string, _requestUrl: string) {
  const url = portalAppUrl("/register");
  url.searchParams.set("invite", token);
  return url.toString();
}
