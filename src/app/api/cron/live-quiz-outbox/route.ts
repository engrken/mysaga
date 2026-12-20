import { NextResponse } from "next/server";
import { maintainAndDispatchPendingLiveQuizOutbox } from "@/lib/live-quiz/outbox";
import { isAuthorizedLiveQuizOutboxRequest } from "@/lib/live-quiz/outbox-cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET(request: Request) {
  if (!isAuthorizedLiveQuizOutboxRequest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const result = await maintainAndDispatchPendingLiveQuizOutbox(25);
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" }
    });
  } catch {
    return NextResponse.json(
      { error: "Live Quiz notification dispatch failed. Pending items remain available for retry." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
