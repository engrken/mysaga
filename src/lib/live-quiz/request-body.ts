export type LiveQuizJsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: "EMPTY" | "TOO_LARGE" | "INVALID_JSON" };

/**
 * Read a small JSON command body without buffering an unbounded request.
 * Checks Content-Length early, then enforces the same limit while streaming
 * so chunked requests cannot bypass the ceiling.
 */
export async function readBoundedLiveQuizJsonBody(
  request: Request,
  maxBytes: number
): Promise<LiveQuizJsonBodyResult> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("The Live Quiz request body limit must be a positive safe integer.");
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength)) {
    const declaredBytes = Number(contentLength);
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes > maxBytes) {
      try { await request.body?.cancel(); } catch {}
      return { ok: false, reason: "TOO_LARGE" };
    }
  }

  if (!request.body) return { ok: false, reason: "EMPTY" };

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
        try { await reader.cancel("Live Quiz JSON body exceeds its byte limit."); } catch {}
        return { ok: false, reason: "TOO_LARGE" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: "INVALID_JSON" };
  } finally {
    try { reader.releaseLock(); } catch {}
  }

  if (totalBytes === 0) return { ok: false, reason: "EMPTY" };

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let source: string;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, reason: "INVALID_JSON" };
  }

  if (!source.trim()) return { ok: false, reason: "EMPTY" };
  try {
    return { ok: true, value: JSON.parse(source) as unknown };
  } catch {
    return { ok: false, reason: "INVALID_JSON" };
  }
}
