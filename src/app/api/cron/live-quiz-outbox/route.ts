import { NextResponse } from "next/server";
import { maintainAndDispatchPendingLiveQuizOutbox } from "@/lib/live-quiz/outbox";
import { isAuthorizedLiveQuizOutboxRequest } from "@/lib/live-quiz/outbox-cron-auth";
import { expireStaleLiveQuizSessions } from "@/lib/live-quiz/session-maintenance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET(request: Request) {
  if (!isAuthorizedLiveQuizOutboxRequest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  try {
    // Expire at most five abandoned sessions before draining the outbox so
    // their cancellation wake-ups are eligible for this same scheduled pass.
    const staleSessionMaintenance = await expireStaleLiveQuizSessions(5);
    const outboxMaintenance = await maintainAndDispatchPendingLiveQuizOutbox(25);
    return NextResponse.json({
      ...outboxMaintenance,
      expiredSessions: staleSessionMaintenance.expiredSessions,
      staleSessionCutoffAt: staleSessionMaintenance.cutoffAt
    }, {
      status: 200,
      headers: { "Cache-Control": "no-store" }
    });
  } catch {
    return NextResponse.json(
      { error: "Live Quiz scheduled maintenance failed. Pending items remain available for retry." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
