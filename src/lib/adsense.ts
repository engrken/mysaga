const PUBLISHER_ID_PATTERN = new RegExp("^[0-9]{16}$");

export const PUBLIC_ADSENSE_HOSTS = new Set([
  "sagaportal.online",
  "www.sagaportal.online"
]);

/** Return only a syntactically valid, server-configured AdSense publisher ID. */
export function getAdSensePublisherId(): string | null {
  const publisherId = process.env.ADSENSE_PUBLISHER_ID?.trim() ?? "";
  return PUBLISHER_ID_PATTERN.test(publisherId) ? publisherId : null;
}

/**
 * Do not load Google advertising code until the real Google-certified CMP and
 * the required regional consent signalling have been integrated and verified.
 * Setting this flag is an owner-operated release gate, not a substitute for a CMP.
 */
export function getAdSenseScriptSrc(): string | null {
  const publisherId = getAdSensePublisherId();
  if (
    !publisherId ||
    process.env.SAGA_ADSENSE_CMP_READY !== "true" ||
    process.env.SAGA_ADSENSE_EDITORIAL_REVIEW_READY !== "true"
  ) return null;

  return "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-" + publisherId;
}

export function isPublicAdSenseHost(hostname: string): boolean {
  return PUBLIC_ADSENSE_HOSTS.has(hostname.toLowerCase());
}
