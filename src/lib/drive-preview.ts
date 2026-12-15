/**
 * Resolve supported Google Drive file/document URLs to Google's embeddable
 * preview endpoint. Folder shares and other provider URLs intentionally
 * remain external links and must not be treated as individual file previews.
 *
 * This is URL-shape validation only; it does not verify sharing permissions.
 */
export function getGoogleDrivePreviewUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    if (url.hostname !== "drive.google.com" && url.hostname !== "docs.google.com") return "";
    const id = url.pathname.match(/\\/(?:file|document)\\/d\\/([^/]+)/)?.[1] ?? url.searchParams.get("id");
    return id ? "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/preview" : "";
  } catch {
    return "";
  }
}
