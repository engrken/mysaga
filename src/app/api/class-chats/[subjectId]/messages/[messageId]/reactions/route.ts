import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const reactionSchema = z.object({ emoji: z.enum(["❤️", "👍", "😂", "😮", "😢", "🎉", "🔥", "🙏"]) }).strict();
type Context = { params: Promise<{ subjectId: string; messageId: string }> };

async function resolveMessage(subjectId: string, messageId: string, schoolId: string) {
  return prisma.classChatMessage.findFirst({
    where: { id: messageId, subjectId, schoolId, deletedAt: null }, select: { id: true }
  });
}

export async function POST(request: Request, context: Context) {
  const { subjectId, messageId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);
  const throttle = await checkAuthThrottle(request, `class-chat-react:${access.user.id}`, 60, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are reacting too frequently. Please try again shortly." }, 429);
  const parsed = reactionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Choose one of the supported emoji reactions." }, 400);
  const message = await resolveMessage(subjectId, messageId, access.subject.schoolId);
  if (!message) return reply({ error: "This message is not available in this class group." }, 404);
  const reaction = await prisma.classChatMessageReaction.upsert({
    where: { schoolId_subjectId_messageId_userId: { schoolId: access.subject.schoolId, subjectId, messageId, userId: access.user.id } },
    create: { schoolId: access.subject.schoolId, subjectId, messageId, userId: access.user.id, emoji: parsed.data.emoji },
    update: { emoji: parsed.data.emoji }
  });
  return reply({ reaction: { emoji: reaction.emoji } }, 201);
}

export async function DELETE(request: Request, context: Context) {
  const { subjectId, messageId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);
  const throttle = await checkAuthThrottle(request, `class-chat-react:${access.user.id}`, 60, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are reacting too frequently. Please try again shortly." }, 429);
  const message = await resolveMessage(subjectId, messageId, access.subject.schoolId);
  if (!message) return reply({ error: "This message is not available in this class group." }, 404);
  await prisma.classChatMessageReaction.deleteMany({
    where: { schoolId: access.subject.schoolId, subjectId, messageId, userId: access.user.id }
  });
  return reply({ removed: true });
}
