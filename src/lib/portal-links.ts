export const SAGA_APP_ORIGIN = "https://my.sagaportal.online";

/**
 * Build user-facing SAGA notification links from the canonical application
 * origin. Do not derive emailed links from request hosts or legacy Vercel URLs.
 */
export function portalAppUrl(pathname: string) {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return new URL(path, SAGA_APP_ORIGIN);
}
