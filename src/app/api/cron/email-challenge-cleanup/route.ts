import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { pruneExpiredEmailChallenges } from "@/lib/email-challenge-cleanup";
import { withEmailChallengeCleanupWorkerContextTransaction } from "@/lib/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from(secret ? `Bearer ${secret}` : "");
  return Boolean(secret) && supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  const result = await pruneExpiredEmailChallenges(withEmailChallengeCleanupWorkerContextTransaction);
  return NextResponse.json(result, { headers });
}
