import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess, findClassChatSubjectInTransaction } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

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

  const cleanupCheck = await withSchoolPrincipalContextTransaction({
    id: access.user.id,
    schoolId: access.user.schoolId,
    role: access.user.role,
    isDemo: access.user.isDemo
  }, async tx => {
    const subject = await findClassChatSubjectInTransaction(tx, access.user, subjectId);
    if (!subject) return { kind: "unavailable" as const };
    const linkedMessage = await tx.classChatMessage.findFirst({
      where: { subjectId: subject.id, fileKey },
      select: { id: true }
    });
    return linkedMessage ? { kind: "linked" as const } : { kind: "delete" as const };
  }).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (cleanupCheck.kind === "unauthorized" || cleanupCheck.kind === "unavailable") {
    return reply({ error: "This class conversation is not available to your account." }, 404);
  }
  if (cleanupCheck.kind === "linked") {
    return reply({ error: "This attachment is already part of a sent message." }, 409);
  }

  try {
    await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: fileKey }));
    return reply({ discarded: true });
  } catch (cause) {
    console.error("Unsent class chat attachment cleanup failed:", cause);
    return reply({ error: "The temporary attachment could not be removed right now." }, 503);
  }
}
