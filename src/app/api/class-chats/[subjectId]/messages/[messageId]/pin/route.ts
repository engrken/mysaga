import { NextResponse } from "next/server";
import { findClassChatAccess } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
type Context = { params: Promise<{ subjectId: string; messageId: string }> };

export async function POST(request: Request, context: Context) {
  const { subjectId, messageId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);
  if (access.user.role !== "TEACHER") return reply({ error: "Only the class teacher may pin group messages." }, 403);
  const throttle = await checkAuthThrottle(request, `class-chat-pin:${access.user.id}`, 30, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are updating pinned messages too frequently." }, 429);
  const message = await prisma.classChatMessage.findFirst({
    where: { id: messageId, subjectId, schoolId: access.subject.schoolId, deletedAt: null }, select: { id: true }
  });
  if (!message) return reply({ error: "This message is not available in this class group." }, 404);
  await prisma.classChatMessagePin.upsert({
    where: { schoolId_subjectId_messageId: { schoolId: access.subject.schoolId, subjectId, messageId } },
    create: { schoolId: access.subject.schoolId, subjectId, messageId, pinnedById: access.user.id },
    update: { pinnedById: access.user.id }
  });
  return reply({ pinned: true }, 201);
}

export async function DELETE(_request: Request, context: Context) {
  const { subjectId, messageId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);
  if (access.user.role !== "TEACHER") return reply({ error: "Only the class teacher may unpin group messages." }, 403);
  const message = await prisma.classChatMessage.findFirst({
    where: { id: messageId, subjectId, schoolId: access.subject.schoolId }, select: { id: true }
  });
  if (!message) return reply({ error: "This message is not available in this class group." }, 404);
  await prisma.classChatMessagePin.deleteMany({
    where: { schoolId: access.subject.schoolId, subjectId, messageId }
  });
  return reply({ pinned: false });
}
