import { NextResponse } from "next/server";
import { requireRole, requireSchoolAdmin } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { isUpstashLiveQuizTransportConfigured } from "@/lib/live-quiz/upstash-redis-transport";
import { getLiveQuizOperationsHealth } from "@/lib/live-quiz/operations-health";
import { readBoundedLiveQuizJsonBody } from "@/lib/live-quiz/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);
const LOOKBACK_DAYS = 30;
const DEAD_LETTER_LIMIT = 20;
const CLAIM_LEASE_MS = 30_000;

type OutboxSummaryRow = {
  pendingCount: number;
  dueCount: number;
  retryScheduledCount: number;
  expiredClaimCount: number;
  deadLetterCount: number;
  publishedLast24h: number;
  oldestPendingAt: Date | null;
  newestDeadAt: Date | null;
};

type DeadLetterRow = {
  id: string;
  sessionId: string;
  sequence: number;
  attemptCount: number;
  lastErrorCode: string | null;
  deadAt: Date;
  createdAt: Date;
  sessionStatus: string;
};

async function requireLiveQuizOperator(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return { response: error("Unauthorized.", 401) } as const;
  if (teacher.isDemo) return { response: error("Demo accounts cannot access Live Quiz operations.", 423) } as const;

  const operator = await requireSchoolAdmin(teacher.schoolId);
  if (!operator) return { response: error("School administrator access is required.", 403) } as const;

  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-operations:" + operator.id,
    30,
    60_000,
    "identity"
  );
  if (!throttle.allowed) {
    return { response: error("Too many Live Quiz operations requests. Try again shortly.", 429) } as const;
  }

  return { operator } as const;
}

export async function GET(request: Request) {
  const access = await requireLiveQuizOperator(request);
  if ("response" in access) return access.response;

  const observedAt = new Date();
  const lookbackAt = new Date(observedAt.getTime() - LOOKBACK_DAYS * 24 * 60 * 60 * 1_000);
  const expiredLeaseBefore = new Date(observedAt.getTime() - CLAIM_LEASE_MS);

  try {
    const [summaryRows, deadLetters] = await Promise.all([
      prisma.$queryRaw<OutboxSummaryRow[]>`
        SELECT
          COUNT(*) FILTER (
            WHERE outbox."publishedAt" IS NULL AND outbox."deadAt" IS NULL
          )::int AS "pendingCount",
          COUNT(*) FILTER (
            WHERE outbox."publishedAt" IS NULL
              AND outbox."deadAt" IS NULL
              AND outbox."availableAt" <= ${observedAt}
          )::int AS "dueCount",
          COUNT(*) FILTER (
            WHERE outbox."publishedAt" IS NULL
              AND outbox."deadAt" IS NULL
              AND outbox."availableAt" > ${observedAt}
          )::int AS "retryScheduledCount",
          COUNT(*) FILTER (
            WHERE outbox."publishedAt" IS NULL
              AND outbox."deadAt" IS NULL
              AND outbox."claimedAt" < ${expiredLeaseBefore}
          )::int AS "expiredClaimCount",
          COUNT(*) FILTER (
            WHERE outbox."publishedAt" IS NULL AND outbox."deadAt" IS NOT NULL
          )::int AS "deadLetterCount",
          COUNT(*) FILTER (
            WHERE outbox."publishedAt" >= ${new Date(observedAt.getTime() - 24 * 60 * 60 * 1_000)}
          )::int AS "publishedLast24h",
          MIN(outbox."createdAt") FILTER (
            WHERE outbox."publishedAt" IS NULL
              AND outbox."deadAt" IS NULL
              AND outbox."availableAt" <= ${observedAt}
          ) AS "oldestPendingAt",
          MAX(outbox."deadAt") FILTER (
            WHERE outbox."deadAt" IS NOT NULL
          ) AS "newestDeadAt"
        FROM "LmsLiveQuizOutbox" AS outbox
        INNER JOIN "LmsLiveQuizSession" AS liveSession
          ON liveSession."id" = outbox."sessionId"
        WHERE liveSession."schoolId" = ${access.operator.schoolId}
          AND liveSession."createdAt" >= ${lookbackAt}
      `,
      prisma.$queryRaw<DeadLetterRow[]>`
        SELECT
          outbox."id",
          outbox."sessionId",
          outbox."sequence",
          outbox."attemptCount",
          outbox."lastErrorCode",
          outbox."deadAt",
          outbox."createdAt",
          liveSession."status" AS "sessionStatus"
        FROM "LmsLiveQuizOutbox" AS outbox
        INNER JOIN "LmsLiveQuizSession" AS liveSession
          ON liveSession."id" = outbox."sessionId"
        WHERE liveSession."schoolId" = ${access.operator.schoolId}
          AND liveSession."createdAt" >= ${lookbackAt}
          AND outbox."publishedAt" IS NULL
          AND outbox."deadAt" IS NOT NULL
        ORDER BY outbox."deadAt" DESC, outbox."createdAt" DESC
        LIMIT ${DEAD_LETTER_LIMIT}
      `
    ]);

    const summary = summaryRows[0];
    const runtimeEnabled = isLiveQuizRuntimeEnabled();
    const providerConfigured = isUpstashLiveQuizTransportConfigured();
    const health = getLiveQuizOperationsHealth({
      runtimeEnabled,
      providerConfigured,
      deadLetterCount: summary?.deadLetterCount ?? 0,
      expiredClaimCount: summary?.expiredClaimCount ?? 0,
      oldestPendingAt: summary?.oldestPendingAt ?? null,
      now: observedAt
    });
    return reply({
      observedAt: observedAt.toISOString(),
      lookbackDays: LOOKBACK_DAYS,
      runtimeEnabled,
      providerConfigured,
      health,
      summary: {
        pendingCount: summary?.pendingCount ?? 0,
        dueCount: summary?.dueCount ?? 0,
        retryScheduledCount: summary?.retryScheduledCount ?? 0,
        expiredClaimCount: summary?.expiredClaimCount ?? 0,
        deadLetterCount: summary?.deadLetterCount ?? 0,
        publishedLast24h: summary?.publishedLast24h ?? 0,
        oldestPendingAt: summary?.oldestPendingAt?.toISOString() ?? null,
        newestDeadAt: summary?.newestDeadAt?.toISOString() ?? null
      },
      deadLetters: deadLetters.map(item => ({
        id: item.id,
        sessionId: item.sessionId,
        sequence: item.sequence,
        attemptCount: item.attemptCount,
        lastErrorCode: item.lastErrorCode,
        deadAt: item.deadAt.toISOString(),
        createdAt: item.createdAt.toISOString(),
        sessionStatus: item.sessionStatus
      }))
    });
  } catch {
    return error("Could not read Live Quiz outbox health for this school.", 503);
  }
}

export async function POST(request: Request) {
  const access = await requireLiveQuizOperator(request);
  if ("response" in access) return access.response;

  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-operations-requeue:" + access.operator.id,
    5,
    15 * 60_000,
    "identity"
  );
  if (!throttle.allowed) return error("Too many outbox recovery requests. Wait before retrying.", 429);

  if (!isLiveQuizRuntimeEnabled() || !isUpstashLiveQuizTransportConfigured()) {
    return error("Live Quiz is not enabled with a valid shared notification provider in this environment.", 423);
  }

  const body = await readBoundedLiveQuizJsonBody(request, 4_096);
  if (!body.ok) {
    if (body.reason === "TOO_LARGE" || body.reason === "EMPTY") {
      return error("The recovery request is empty or too large.", 413);
    }
    return error("The recovery request is not valid JSON.", 400);
  }
  const outboxId = body.value && typeof body.value === "object" && !Array.isArray(body.value)
    ? (body.value as Record<string, unknown>).outboxId
    : null;
  if (typeof outboxId !== "string" || outboxId.length < 1 || outboxId.length > 128) {
    return error("Choose a valid dead-lettered notification.", 400);
  }

  try {
    const requeued = await prisma.$transaction(async tx => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT outbox."id"
        FROM "LmsLiveQuizOutbox" AS outbox
        INNER JOIN "LmsLiveQuizSession" AS liveSession
          ON liveSession."id" = outbox."sessionId"
        WHERE outbox."id" = ${outboxId}
          AND liveSession."schoolId" = ${access.operator.schoolId}
          AND outbox."publishedAt" IS NULL
          AND outbox."deadAt" IS NOT NULL
        FOR UPDATE OF outbox
      `;
      if (!locked.length) return false;

      await tx.lmsLiveQuizOutbox.update({
        where: { id: locked[0].id },
        data: {
          attemptCount: 0,
          availableAt: new Date(),
          claimedAt: null,
          claimToken: null,
          deadAt: null,
          lastErrorCode: null
        }
      });
      await tx.auditEvent.create({
        data: {
          actorId: access.operator.id,
          action: "LIVE_QUIZ_OUTBOX_REQUEUED",
          entity: "LmsLiveQuizOutbox",
          entityId: locked[0].id
        }
      });
      return true;
    });

    if (!requeued) return error("Dead-lettered notification not found for this school.", 404);

    return reply({
      requeued: true,
      message: "The notification was returned to the bounded retry queue. A normal event-triggered or scheduled worker will attempt delivery; students can still recover session state from the durable event history."
    });
  } catch {
    return error("Could not requeue the dead-lettered notification. Its current state was not changed.", 503);
  }
}
