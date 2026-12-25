import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorizedLiveQuizOutboxRequest } from "@/lib/live-quiz/outbox-cron-auth";
import { reconcileR2UploadIntents } from "@/lib/r2-upload-intents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

const inputSchema = z.object({
  apply: z.boolean().optional().default(false),
  confirmation: z.string().max(80).optional(),
  limit: z.number().int().min(1).max(5).optional().default(5)
}).strict();

export async function POST(request: Request) {
  const cleanupSecret = process.env.R2_UPLOAD_CLEANUP_SECRET ?? "";
  if (cleanupSecret.length < 32 || !isAuthorizedLiveQuizOutboxRequest(request, cleanupSecret)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }

  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid R2 reconciliation request." }, { status: 400, headers });
  }

  if (parsed.data.apply && (
    process.env.R2_UPLOAD_CLEANUP_ENABLED !== "true" ||
    parsed.data.confirmation !== "DELETE_UNREFERENCED_R2_UPLOADS"
  )) {
    return NextResponse.json({
      error: "Deletion is disabled. It requires R2_UPLOAD_CLEANUP_ENABLED=true and the exact confirmation phrase."
    }, { status: 403, headers });
  }

  try {
    const summary = await reconcileR2UploadIntents({
      apply: parsed.data.apply,
      limit: parsed.data.limit
    });
    return NextResponse.json({ ok: true, ...summary }, { headers });
  } catch {
    console.error("R2 upload-intent reconciliation failed.");
    return NextResponse.json({ error: "Storage reconciliation could not be completed." }, { status: 503, headers });
  }
}
