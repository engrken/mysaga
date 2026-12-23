import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const PAGE_SIZE = 50;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const inputSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  replyToMessageId: z.string().trim().min(1).max(64).optional()
}).strict();

type Context = { params: Promise<{ subjectId: string }> };

function serializeMessage(message: {
  id: string; text: string; createdAt: Date;
  author: { id: string; fullName: string; role: string };
  replyToMessage?: { id: string; text: string; author: { id: string; fullName: string; role: string } } | null;
  reactions?: Array<{ emoji: string; userId: string }>;
  pin?: { id: string } | null;
}, currentUserId: string) {
  const grouped = new Map<string, { emoji: string; count: number; reactedByMe: boolean }>();
  for (const reaction of message.reactions ?? []) {
    const current = grouped.get(reaction.emoji) ?? { emoji: reaction.emoji, count: 0, reactedByMe: false };
    current.count += 1;
    current.reactedByMe ||= reaction.userId === currentUserId;
    grouped.set(reaction.emoji, current);
  }
  return {
    id: message.id, text: message.text, createdAt: message.createdAt.toISOString(), author: message.author,
    replyToMessage: message.replyToMessage ? {
      id: message.replyToMessage.id, text: message.replyToMessage.text, author: message.replyToMessage.author
    } : null,
    reactions: [...grouped.values()],
    isPinned: Boolean(message.pin)
  };
}

const messageSelect = {
  id: true, text: true, createdAt: true,
  author: { select: { id: true, fullName: true, role: true } },
  replyToMessage: { select: { id: true, text: true, author: { select: { id: true, fullName: true, role: true } } } },
  reactions: { select: { emoji: true, userId: true } },
  pin: { select: { id: true } }
} as const;

export async function GET(request: Request, context: Context) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);
  const throttle = await checkAuthThrottle(request, `class-chat-read:${access.user.id}`, 120, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are refreshing messages too frequently. Please try again shortly." }, 429);

  const beforeId = new URL(request.url).searchParams.get("before");
  let cursor: { id: string } | undefined;
  if (beforeId) {
    if (beforeId.length > 64) return reply({ error: "The message history cursor is invalid." }, 400);
    const cursorMessage = await prisma.classChatMessage.findFirst({
      where: { id: beforeId, subjectId, schoolId: access.subject.schoolId }, select: { id: true }
    });
    if (!cursorMessage) return reply({ error: "This message history position is no longer available. Refresh the conversation." }, 400);
    cursor = { id: cursorMessage.id };
  }

  const readBoundary = new Date();
  const rows = await prisma.classChatMessage.findMany({
    where: { subjectId, schoolId: access.subject.schoolId, deletedAt: null },
    ...(cursor ? { cursor, skip: 1 } : {}),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    select: messageSelect
  });
  const hasMore = rows.length > PAGE_SIZE;
  const pageRows = rows.slice(0, PAGE_SIZE);
  if (!cursor) {
    await prisma.classChatReadReceipt.upsert({
      where: { subjectId_userId: { subjectId, userId: access.user.id } },
      create: { schoolId: access.subject.schoolId, subjectId, userId: access.user.id, lastReadAt: readBoundary },
      update: { lastReadAt: readBoundary }
    });
  }
  return reply({
    messages: pageRows.reverse().map(message => serializeMessage(message, access.user.id)),
    currentUser: { id: access.user.id, role: access.user.role, fullName: access.user.fullName },
    limit: PAGE_SIZE, hasMore,
    nextCursor: hasMore ? pageRows[pageRows.length - 1]?.id ?? null : null
  });
}

export async function POST(request: Request, context: Context) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);
  const throttle = await checkAuthThrottle(request, `class-chat-send:${access.user.id}`, 30, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are sending messages too quickly. Please wait before trying again." }, 429);
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Write a text or emoji message of up to 4,000 characters. Chat attachments are not supported." }, 400);

  const { text, replyToMessageId } = parsed.data;
  if (replyToMessageId) {
    const target = await prisma.classChatMessage.findFirst({
      where: { id: replyToMessageId, subjectId, schoolId: access.subject.schoolId, deletedAt: null },
      select: { id: true }
    });
    if (!target) return reply({ error: "You can reply only to an available message in this class group." }, 404);
  }
  const readBoundary = new Date();
  const created = await prisma.classChatMessage.create({
    data: { schoolId: access.subject.schoolId, subjectId, authorId: access.user.id, text,
      ...(replyToMessageId ? { replyToMessageId } : {}) },
    select: messageSelect
  });
  await prisma.classChatReadReceipt.upsert({
    where: { subjectId_userId: { subjectId, userId: access.user.id } },
    create: { schoolId: access.subject.schoolId, subjectId, userId: access.user.id, lastReadAt: readBoundary },
    update: { lastReadAt: readBoundary }
  });
  return reply({ message: serializeMessage(created, access.user.id) }, 201);
}
