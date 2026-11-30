import { randomUUID } from "node:crypto";

export const COGNIX_REPORT_COOLDOWN_MS = 60_000;

/** Best-effort per-process suppression; this is not a distributed rate limiter. */
export function canReportCognixEvent(lastReportedAt: number | undefined, now: number) {
  return lastReportedAt === undefined || now - lastReportedAt >= COGNIX_REPORT_COOLDOWN_MS;
}

export function buildCognixErrorEvent(
  app: "saga",
  occurredAt = new Date().toISOString(),
  eventId = randomUUID(),
) {
  return {
    schemaVersion: 1 as const,
    eventId,
    occurredAt,
    app,
    category: "database_unavailable" as const,
    severity: "critical" as const,
    component: "database" as const,
    operationCode: "read" as const,
    httpStatus: 503,
    dependencyCode: "primary_database" as const,
    environment: process.env.VERCEL_ENV === "production" ? "production" as const : "staging" as const,
  };
}
