const DRIVE_FILE_ID = "[A-Za-z0-9_-]+";

export function validDriveLink(value: string): boolean {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    if (url.hostname === "drive.google.com") {
      const filePath = new RegExp("^/file/d/" + DRIVE_FILE_ID + "(?:/|$)");
      if (filePath.test(url.pathname)) return true;
      if (url.pathname === "/open" || url.pathname === "/uc") return new RegExp("^" + DRIVE_FILE_ID + "$").test(url.searchParams.get("id") || "");
      return false;
    }
    if (url.hostname === "docs.google.com") {
      const docPath = new RegExp("^/(?:document|spreadsheets|presentation|drawings)/d/" + DRIVE_FILE_ID + "(?:/|$)");
      const formPath = new RegExp("^/forms/d/(?:e/)?" + DRIVE_FILE_ID + "(?:/|$)");
      return docPath.test(url.pathname) || formPath.test(url.pathname);
    }
    return false;
  } catch { return false; }
}


const EXTERNAL_STORAGE_HOSTS = [
  "drive.google.com",
  "docs.google.com",
  "onedrive.live.com",
  "1drv.ms",
  "sharepoint.com",
  "dropbox.com",
  "dropboxusercontent.com",
  "box.com",
  "mega.nz",
  "mega.co.nz",
  "mediafire.com",
  "pcloud.com",
  "icloud.com",
  "wetransfer.com"
];

function matchesStorageHost(hostname: string, domain: string) {
  return hostname === domain || hostname.endsWith("." + domain);
}

/**
 * Validates HTTPS share/download destinations from common file-storage providers.
 * This validates the host, not the provider's sharing permissions.
 */
export function validExternalStorageLink(value: string): boolean {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase();
    return EXTERNAL_STORAGE_HOSTS.some(domain => matchesStorageHost(host, domain));
  } catch {
    return false;
  }
}


/**
 * Detect provider-managed URLs inside already-sanitized activity HTML.
 * This metadata-only check never contacts the provider or verifies sharing ACLs.
 */
export function containsExternalStorageLink(html: string | null | undefined): boolean {
  if (!html) return false;
  const hrefPattern = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const match of html.matchAll(hrefPattern)) {
    const href = (match[1] ?? match[2] ?? "").replace(/&amp;/gi, "&");
    if (validExternalStorageLink(href)) return true;
  }
  return false;
}
