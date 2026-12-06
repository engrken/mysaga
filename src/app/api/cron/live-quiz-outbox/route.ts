import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { dispatchPendingLiveQuizOutbox } from "@/lib/live-quiz/outbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") || "";
  const expected = secret ? "Bearer " + secret : "";
  if (!secret || Buffer.byteLength(supplied) !== Buffer.byteLength(expected)) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const result = await dispatchPendingLiveQuizOutbox(25);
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
