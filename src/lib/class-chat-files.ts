const allowedMimeTypes = new Set([
  "application/pdf",
  "application/rtf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/ogg",
  "audio/webm",
  "text/csv",
  "text/plain",
  "text/rtf"
]);

const extensionMimeTypes: Record<string, string> = {
  ".pdf": "application/pdf",
  ".rtf": "application/rtf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".csv": "text/csv",
  ".txt": "text/plain"
};

export const CLASS_CHAT_ATTACHMENT_ACCEPT = ".pdf,.rtf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.gif,.jpg,.jpeg,.png,.webp,.mp4,.webm,.mp3,.m4a,.wav,.ogg,.csv,.txt";

export function isAllowedClassChatMimeType(value: string | null | undefined): value is string {
  return Boolean(value && allowedMimeTypes.has(value.trim().toLowerCase()));
}

export function resolveClassChatMimeType(fileName: string, contentType: string | null | undefined): string | null {
  const normalized = contentType?.trim().toLowerCase() || "";
  const extension = fileName.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  const expectedType = extensionMimeTypes[extension];
  if (!expectedType) return null;
  if (normalized && normalized !== "application/octet-stream" && normalized !== expectedType) return null;
  return expectedType;
}
