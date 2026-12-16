/**
 * Resolve supported Google Drive file/document URLs to Google's embeddable
 * preview endpoint. Folder shares and other provider URLs remain external links
 * and must not be treated as individual file previews.
 *
 * This validates URL shape only; it does not verify provider sharing permissions.
 */
export function getGoogleDrivePreviewUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return "";

    let id = "";
    if (url.hostname === "drive.google.com") {
      const filePath = url.pathname.match(/(?:^|\/)file\/d\/([A-Za-z0-9_-]+)(?:\/|$)/);
      if (filePath) id = filePath[1];
      else if (url.pathname === "/open" || url.pathname === "/uc") {
        const queryId = url.searchParams.get("id") || "";
        if (/^[A-Za-z0-9_-]+$/.test(queryId)) id = queryId;
      }
    } else if (url.hostname === "docs.google.com") {
      const documentPath = url.pathname.match(/(?:^|\/)document\/d\/([A-Za-z0-9_-]+)(?:\/|$)/);
      if (documentPath) id = documentPath[1];
    }

    return id ? "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/preview" : "";
  } catch {
    return "";
  }
}
