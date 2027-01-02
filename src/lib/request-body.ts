/** Ceiling for signed-out routes, whose bodies are a few short fields. */
export const PUBLIC_JSON_BODY_BYTES = 16 * 1024;
/** Ceiling for signed-in JSON routes, including long authored content and class rosters. */
export const DEFAULT_JSON_BODY_BYTES = 1024 * 1024;
/** Ceiling for lesson, activity and quiz authoring; just under the platform request cap. */
export const AUTHORING_JSON_BODY_BYTES = 4 * 1024 * 1024;

export class RequestBodyTooLargeError extends Error {
  constructor() {
    super("Request body exceeds the configured byte limit.");
    this.name = "RequestBodyTooLargeError";
  }
}

export class InvalidRequestBodyError extends Error {
  constructor() {
    super("Request body is not valid JSON.");
    this.name = "InvalidRequestBodyError";
  }
}

/**
 * Read request text under a hard streamed byte limit.
 * Content-Length is an early rejection hint; streamed bytes remain authoritative.
 * An absent/empty body returns an empty string so callers can preserve endpoint
 * semantics while still applying a limit before parsing.
 */
export async function readTextBodyLimited(
  request: Request,
  maxBytes: number,
): Promise<string> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("maxBytes must be a positive safe integer.");
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) throw new InvalidRequestBodyError();
    const declaredBytes = Number(declaredLength);
    if (!Number.isSafeInteger(declaredBytes)) throw new InvalidRequestBodyError();
    if (declaredBytes > maxBytes) throw new RequestBodyTooLargeError();
  }

  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try { await reader.cancel(); } catch { /* cancellation is best-effort */ }
        throw new RequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new InvalidRequestBodyError();
  }
}

/**
 * Read and parse a JSON request under a hard byte limit.
 * The shared text reader enforces actual streamed UTF-8 bytes before parsing.
 */
export async function readJsonBodyLimited(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
  const decoded = await readTextBodyLimited(request, maxBytes);
  try {
    return JSON.parse(decoded) as unknown;
  } catch {
    throw new InvalidRequestBodyError();
  }
}

/**
 * Read multipart/form-data under a hard streamed byte limit before invoking
 * the platform multipart parser. The caller should include a bounded allowance
 * for multipart framing and non-file fields in maxBytes.
 */
export async function readFormDataLimited(
  request: Request,
  maxBytes: number,
): Promise<FormData> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("maxBytes must be a positive safe integer.");
  }
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    throw new InvalidRequestBodyError();
  }
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) throw new InvalidRequestBodyError();
    const declaredBytes = Number(declaredLength);
    if (!Number.isSafeInteger(declaredBytes)) throw new InvalidRequestBodyError();
    if (declaredBytes > maxBytes) throw new RequestBodyTooLargeError();
  }
  if (!request.body) throw new InvalidRequestBodyError();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try { await reader.cancel(); } catch { /* cancellation is best-effort */ }
        throw new RequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const boundedRequest = new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: bytes,
    });
    return await boundedRequest.formData();
  } catch {
    throw new InvalidRequestBodyError();
  }
}

