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
 * Read raw request bytes under a hard byte limit. Non-JSON consumers must use
 * this before FormData or other parsing so large bodies are never buffered
 * without an authoritative streamed byte cap.
 */
export async function readRequestBodyBytesLimited(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("maxBytes must be a positive safe integer.");
  }
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\\d+$/.test(declaredLength)) throw new InvalidRequestBodyError();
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
        try { await reader.cancel(); } catch { /* best-effort stream cancellation */ }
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
  return bytes;
}

/**
 * Read and parse a JSON request under a hard byte limit.
 * Content-Length is an early rejection hint; streamed bytes remain authoritative.
 */
export async function readJsonBodyLimited(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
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
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return JSON.parse(decoded) as unknown;
  } catch {
    throw new InvalidRequestBodyError();
  }
}
