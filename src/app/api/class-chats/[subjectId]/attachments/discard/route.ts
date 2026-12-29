import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess, withClassChatAccessTransaction } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const schema = z.object({ fileKey: z.string().trim().min(1).max(900) });
const MAX_DISCARD_REQUEST_BYTES = 2048;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

export async function POST(request: Request, context: { params: Promise<{ subjectId: string }> }) {
  if (isCrossOriginMutation(request)) return reply({ error: "Cross-origin attachment cleanup is not allowed." }, 403);
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  const throttle = await checkAuthThrottle(request, `class-chat-discard:${access.user.id}`, 20, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "Too many attachment cleanup requests. Please try again shortly." }, 429);

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_DISCARD_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return reply({ error: tooLarge ? "The attachment cleanup request is too large." : "The attachment reference is invalid." }, tooLarge ? 413 : 400);
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return reply({ error: "The attachment reference is invalid." }, 400);
  const { fileKey } = parsed.data;
  const expectedPrefix = `class-chat-messages/${subjectId}/${access.user.id}/`;
  if (!fileKey.startsWith(expectedPrefix) || fileKey.includes("..") || fileKey.includes("\\")) {
    return reply({ error: "The attachment does not belong to this class conversation." }, 404);
  }

  const check = await withClassChatAccessTransaction(subjectId, async tx => ({
    linkedMessage: await tx.classChatMessage.findFirst({
      where: { subjectId, fileKey },
      select: { id: true }
    })
  }));
  if (!check) return reply({ error: "This class conversation is not available to your account." }, 404);
  if (check.linkedMessage) return reply({ error: "This attachment is already part of a sent message." }, 409);

  try {
    await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: fileKey }));
    return reply({ discarded: true });
  } catch (cause) {
    console.error("Unsent class chat attachment cleanup failed:", cause);
    return reply({ error: "The temporary attachment could not be removed right now." }, 503);
  }
}
