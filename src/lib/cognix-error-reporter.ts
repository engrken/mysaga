import { after } from "next/server";
import { buildCognixErrorEvent, canReportCognixEvent } from "@/lib/cognix-error-event";

/**
 * Best-effort technical event delivery after the health response is sent.
 * Only fixed service metadata is sent; request, user, tenant and database data
 * are never accepted by this adapter.
 *
 * The cooldown is per warm serverless process, not a distributed guarantee.
 * Cognix should still deduplicate incidents if cross-instance aggregation is needed.
 */
const lastReportedAtByEnvironment = new Map<string, number>();

export function reportCognixDatabaseUnavailable() {
  const baseUrl = process.env.COGNIX_API_URL?.trim();
  const token = process.env.COGNIX_API_KEY?.trim();
  if (!baseUrl || !token) return;

  let endpoint: URL;
  try {
    endpoint = new URL("/api/v1/errors", baseUrl);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) return;
  } catch {
    return;
  }

  const environment = process.env.VERCEL_ENV === "production" ? "production" : "staging";
  const now = Date.now();
  const lastReportedAt = lastReportedAtByEnvironment.get(environment);
  if (!canReportCognixEvent(lastReportedAt, now)) return;

  // Claim the local cooldown before scheduling so concurrent requests in this
  // warm process do not enqueue duplicate reports. Cold starts/other instances
  // may still report independently.
  lastReportedAtByEnvironment.set(environment, now);
  const event = buildCognixErrorEvent("saga", new Date(now).toISOString());

  after(async () => {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json"
        },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(2_500),
        cache: "no-store"
      });
      if (!response.ok) {
        console.warn("[cognix-error-report] delivery rejected", {
          app: "saga",
          status: response.status
        });
      }
    } catch {
      console.warn("[cognix-error-report] delivery unavailable", { app: "saga" });
    }
  });
}
