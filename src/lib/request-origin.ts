const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Reject browser mutations that originate from another origin, including
 * sibling subdomains that are same-site and therefore may carry SameSite=Lax
 * cookies. Non-browser clients without Fetch Metadata remain supported.
 */
export function isCrossOriginMutation(request: Request): boolean {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).origin !== new URL(request.url).origin;
    } catch {
      return true;
    }
  }

  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  return fetchSite === "cross-site" || fetchSite === "same-site";
}
