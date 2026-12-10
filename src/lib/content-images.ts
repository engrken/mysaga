export const CONTENT_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif"
] as const;

export type ContentImageMimeType = typeof CONTENT_IMAGE_MIME_TYPES[number];
export type ContentImagePurpose = "LMS_LESSON" | "CLASS_ACTIVITY";

export type ContentImageDraft = {
  id: string;
  fileKey: string;
  name: string;
  fileType: ContentImageMimeType;
  sizeBytes: number;
};

export function isContentImageMimeType(value: string): value is ContentImageMimeType {
  return (CONTENT_IMAGE_MIME_TYPES as readonly string[]).includes(value.toLowerCase());
}

export function contentImageObjectKey(
  purpose: ContentImagePurpose,
  classId: string,
  teacherId: string,
  imageId: string
) {
  const bucketPath = purpose === "LMS_LESSON" ? "lms" : "activity";
  return "content-images/" + bucketPath + "/" + classId + "/" + teacherId + "/" + imageId;
}

export function contentImagePurposeFromKey(key: string): ContentImagePurpose | null {
  if (key.startsWith("content-images/lms/")) return "LMS_LESSON";
  if (key.startsWith("content-images/activity/")) return "CLASS_ACTIVITY";
  return null;
}

export function extractContentImageIds(html: string) {
  const ids = new Set<string>();
  const pattern = /<img\b[^>]*\bsrc\s*=\s*(["'])\/api\/content-images\/([a-f0-9-]{36})(?:\?[^"']*)?\1[^>]*>/gi;
  for (const match of html.matchAll(pattern)) {
    const id = match[2];
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      ids.add(id);
    }
  }
  return [...ids];
}

export function normalizeContentImageUrls(html: string, purpose: ContentImagePurpose) {
  // Keep only the non-secret lookup discriminator. The class ID is required for
  // an unsaved teacher preview, but persisted image delivery resolves ownership
  // from the attachment relationship instead.
  return html.replace(
    /(\bsrc\s*=\s*["'])\/api\/content-images\/([a-f0-9-]{36})(?:\?[^"']*)?(["'])/gi,
    "$1/api/content-images/$2?purpose=" + purpose + "$3"
  );
}
