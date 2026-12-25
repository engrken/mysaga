import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { discardR2UploadIntent } from "@/lib/r2-upload-intents";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const schema = z.object({ fileKey: z.string().trim().min(1).max(900) });
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

export async function POST(request: Request, context: { params: Promise<{ subjectId: string }> }) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  const throttle = await checkAuthThrottle(request, `class-chat-discard:${access.user.id}`, 20, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "Too many attachment cleanup requests. Please try again shortly." }, 429);

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "The attachment reference is invalid." }, 400);
  const { fileKey } = parsed.data;
  const expectedPrefix = `class-chat-messages/${subjectId}/${access.user.id}/`;
  if (!fileKey.startsWith(expectedPrefix) || fileKey.includes("..") || fileKey.includes("\\")) {
    return reply({ error: "The attachment does not belong to this class conversation." }, 404);
  }

  const linkedMessage = await prisma.classChatMessage.findFirst({
    where: { subjectId, fileKey },
    select: { id: true }
  });
  if (linkedMessage) return reply({ error: "This attachment is already part of a sent message." }, 409);

  try {
    const cleanup = await discardR2UploadIntent({
      fileKey, actorId: access.user.id, schoolId: access.user.schoolId,
      purpose: "CLASS_CHAT_ATTACHMENT", scopeId: subjectId
    });
    if (cleanup.status === "not-found") return reply({ error: "The attachment upload could not be found." }, 404);
    if (cleanup.status === "not-pending") return reply({ error: "The attachment is no longer pending cleanup." }, 409);
    return reply({ discarded: true, cleanupScheduled: true });
  } catch {
    console.error("Unsent class chat attachment cleanup could not be queued.");
    return reply({ error: "The temporary attachment could not be queued for cleanup right now." }, 503);
  }
}
