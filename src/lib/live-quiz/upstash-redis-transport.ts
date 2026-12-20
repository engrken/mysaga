export type LiveQuizWakeupHint = {
  sessionId: string;
  eventSequence: number;
};

type Fetcher = typeof fetch;
type TransportConfig = { url: string; token: string };
type TransportOptions = { url?: string | null; token?: string | null; fetcher?: Fetcher };

function readConfig(options: TransportOptions): TransportConfig | null {
  const rawUrl = options.url ?? process.env.UPSTASH_REDIS_REST_URL ?? "";
  const token = options.token ?? process.env.UPSTASH_REDIS_REST_TOKEN ?? "";
  if (!rawUrl || !token) return null;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return { url: url.toString().replace(/\/+$/, ""), token };
  } catch {
    return null;
  }
}

export function isUpstashLiveQuizTransportConfigured(options: TransportOptions = {}): boolean {
  return Boolean(readConfig(options));
}

function isWakeupHint(value: unknown, sessionId: string): value is LiveQuizWakeupHint {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const hint = value as Record<string, unknown>;
  return Object.keys(hint).length === 2 &&
    hint.sessionId === sessionId &&
    typeof hint.eventSequence === "number" &&
    Number.isSafeInteger(hint.eventSequence) &&
    hint.eventSequence >= 0;
}

function readMessage(line: string, channel: string, sessionId: string): number | null {
  const fragments = line.split(/\s+data:\s*/);
  for (const fragmentValue of fragments) {
    const fragment = fragmentValue.replace(/^data:\s*/, "").trim();
    if (!fragment.startsWith("message,")) continue;
    const firstComma = fragment.indexOf(",");
    const secondComma = fragment.indexOf(",", firstComma + 1);
    if (firstComma < 0 || secondComma < 0) continue;
    if (fragment.slice(firstComma + 1, secondComma) !== channel) continue;
    try {
      const payload: unknown = JSON.parse(fragment.slice(secondComma + 1));
      if (isWakeupHint(payload, sessionId)) return payload.eventSequence;
    } catch {
      // Malformed Pub/Sub data is ignored; durable database replay remains authoritative.
    }
  }
  return null;
}

/**
 * Server-only Upstash Redis REST Pub/Sub adapter. Messages contain only
 * {sessionId,eventSequence}; callers must authorize the session before subscribe.
 */
export function createUpstashLiveQuizTransport(options: TransportOptions = {}) {
  const config = readConfig(options);
  const fetcher = options.fetcher ?? fetch;
  const channelFor = (schoolId: string, sessionId: string) => "saga:live-quiz:" + schoolId + ":" + sessionId;

  return {
    configured: Boolean(config),

    async publish(schoolId: string, sessionId: string, eventSequence: number): Promise<boolean> {
      if (!config || !schoolId || schoolId.length > 128 || !sessionId || sessionId.length > 128 ||
          !Number.isSafeInteger(eventSequence) || eventSequence < 0) return false;
      const channel = channelFor(schoolId, sessionId);
      const payload = JSON.stringify({ sessionId, eventSequence });
      try {
        const response = await fetcher(
          config.url + "/publish/" + encodeURIComponent(channel) + "/" + encodeURIComponent(payload),
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + config.token,
              Accept: "application/json"
            },
            cache: "no-store",
            signal: AbortSignal.timeout(1_000)
          }
        );
        if (!response.ok) return false;
        const result = await response.json() as { result?: unknown; error?: unknown };
        return !result.error && Object.prototype.hasOwnProperty.call(result, "result");
      } catch {
        return false;
      }
    },

    async subscribe(schoolId: string, sessionId: string, signal: AbortSignal, onHint: () => void): Promise<void> {
      if (!config || !schoolId || schoolId.length > 128 || !sessionId || sessionId.length > 128 || signal.aborted) return;
      const channel = channelFor(schoolId, sessionId);
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      try {
        const response = await fetcher(config.url + "/subscribe/" + encodeURIComponent(channel), {
          method: "POST",
          headers: {
            Authorization: "Bearer " + config.token,
            Accept: "text/event-stream"
          },
          cache: "no-store",
          signal
        });
        if (!response.ok || !response.body) return;
        reader = response.body.getReader();
        const decoder = new TextDecoder();
        let pending = "";
        while (!signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) break;
          pending += decoder.decode(chunk.value, { stream: true });
          const lines = pending.split(/\r?\n/);
          pending = lines.pop() ?? "";
          for (const line of lines) {
            if (line.includes("data:") && readMessage(line, channel, sessionId) !== null) onHint();
          }
        }
      } catch {
        // Subscription failure is non-fatal; the SSE bridge continues polling PostgreSQL.
      } finally {
        if (reader) {
          try { await reader.cancel(); } catch {}
          try { reader.releaseLock(); } catch {}
        }
      }
    }
  };
}

export function isUpstashLiveQuizTransportConfigured(): boolean {
  return Boolean(readConfig({}));
}

