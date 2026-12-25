import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess, withClassChatAccessTransaction } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { isAllowedClassChatMimeType, resolveClassChatMimeType } from "@/lib/class-chat-files";
import { getR2BucketName, getR2Client } from "@/lib/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const PAGE_SIZE = 50;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const attachmentSchema = z.object({
  fileKey: z.string().trim().min(1).max(900),
  fileName: z.string().trim().min(1).max(180),
  fileSize: z.number().int().min(1).max(5 * 1024 * 1024),
  mimeType: z.string().trim().min(1).max(255).regex(/^[a-z0-9][a-z0-9.+_\\-]*\\/[a-z0-9][a-z0-9.+_\\-]*$/i).refine(isAllowedClassChatMimeType)
});
const inputSchema = z.object({
  text: z.string().trim().max(4000).default(""),
  attachment: attachmentSchema.optional()
});

type Context = { params: Promise<{ subjectId: string }> };

function serializeMessage(message: {
  id: string; text: string; createdAt: Date; fileName: string | null;
  fileSize: bigint | null; mimeType: string | null; author: { id: string; fullName: string; role: string };
}) {
  return {
    id: message.id,
    text: message.text,
    createdAt: message.createdAt.toISOString(),
    author: message.author,
    attachment: message.fileName ? {
      fileName: message.fileName,
      fileSize: message.fileSize === null ? null : Number(message.fileSize),
      mimeType: message.mimeType
    } : null
  };
}

export async function GET(request: Request, context: Context) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  const throttle = await checkAuthThrottle(request, `class-chat-read:${access.user.id}`, 120, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are refreshing messages too frequently. Please try again shortly." }, 429);

  const beforeId = new URL(request.url).searchParams.get("before");
  if (beforeId && beforeId.length > 64) {
    return reply({ error: "The message history cursor is invalid." }, 400);
  }

  const result = await withClassChatAccessTransaction(subjectId, async (tx, current) => {
    let cursor: { id: string } | undefined;
    if (beforeId) {
      const cursorMessage = await tx.classChatMessage.findFirst({
        where: { id: beforeId, subjectId: current.subject.id },
        select: { id: true }
      });
      if (!cursorMessage) return { kind: "cursor-missing" as const };
      cursor = { id: cursorMessage.id };
    }

    // Only the latest page advances the read receipt. Older-history requests must not
    // mark messages arriving while someone is browsing the history as read.
    const readBoundary = new Date();
    const rows = await tx.classChatMessage.findMany({
      where: { subjectId: current.subject.id },
      ...(cursor ? { cursor, skip: 1 } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: PAGE_SIZE + 1,
      select: {
        id: true, text: true, createdAt: true, fileName: true, fileSize: true, mimeType: true,
        author: { select: { id: true, fullName: true, role: true } }
      }
    });
    const hasMore = rows.length > PAGE_SIZE;
    const pageRows = rows.slice(0, PAGE_SIZE);

    if (!cursor) {
      await tx.classChatReadReceipt.upsert({
        where: { subjectId_userId: { subjectId: current.subject.id, userId: current.user.id } },
        create: { subjectId: current.subject.id, userId: current.user.id, lastReadAt: readBoundary },
        update: { lastReadAt: readBoundary }
      });
    }

    return {
      kind: "page" as const,
      messages: pageRows.reverse().map(serializeMessage),
      currentUser: { id: current.user.id, role: current.user.role, fullName: current.user.fullName },
      limit: PAGE_SIZE,
      hasMore,
      nextCursor: hasMore ? pageRows[pageRows.length - 1]?.id ?? null : null
    };
  });
  if (!result) return reply({ error: "This class conversation is not available to your account." }, 404);
  if (result.kind === "cursor-missing") {
    return reply({ error: "This message history position is no longer available. Refresh the conversation." }, 400);
  }
  return reply({
    messages: result.messages,
    currentUser: result.currentUser,
    limit: result.limit,
    hasMore: result.hasMore,
    nextCursor: result.nextCursor
  });
}

export async function POST(request: Request, context: Context) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  const throttle = await checkAuthThrottle(request, `class-chat-send:${access.user.id}`, 30, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are sending messages too quickly. Please wait before trying again." }, 429);
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Write a message of up to 4,000 characters or attach one file up to 5 MB." }, 400);
  const { text, attachment } = parsed.data;
  if (!text && !attachment) return reply({ error: "Write a message or attach a file before sending." }, 400);

  // Verify the private object before opening the database transaction.
  if (attachment) {
    const expectedPrefix = `class-chat-messages/${subjectId}/${access.user.id}/`;
    if (!attachment.fileKey.startsWith(expectedPrefix) || attachment.fileKey.includes("..") || attachment.fileKey.includes("\\") ||
        resolveClassChatMimeType(attachment.fileName, attachment.mimeType) !== attachment.mimeType) {
      return reply({ error: "The selected attachment is not valid for this conversation." }, 400);
    }
    try {
      const head = await getR2Client().send(new HeadObjectCommand({
        Bucket: getR2BucketName(),
        Key: attachment.fileKey
      }));
      if (head.ContentLength !== attachment.fileSize || (head.ContentType && head.ContentType !== attachment.mimeType)) {
        await getR2Client().send(new DeleteObjectCommand({
          Bucket: getR2BucketName(),
          Key: attachment.fileKey
        })).catch(() => undefined);
        return reply({ error: "The uploaded attachment could not be verified. Please attach it again." }, 400);
      }
    } catch {
      return reply({ error: "The uploaded attachment is unavailable. Please attach it again." }, 400);
    }
  }

  const readBoundary = new Date();
  let created: {
    id: string; text: string; createdAt: Date; fileName: string | null;
    fileSize: bigint | null; mimeType: string | null;
    author: { id: string; fullName: string; role: string };
  } | null = null;
  try {
    created = await withClassChatAccessTransaction(subjectId, async (tx, current) => {
      const message = await tx.classChatMessage.create({
        data: {
          subjectId: current.subject.id,
          authorId: current.user.id,
          text,
          ...(attachment ? {
            fileKey: attachment.fileKey,
            fileName: attachment.fileName,
            fileSize: BigInt(attachment.fileSize),
            mimeType: attachment.mimeType
          } : {})
        },
        select: {
          id: true, text: true, createdAt: true, fileName: true, fileSize: true, mimeType: true,
          author: { select: { id: true, fullName: true, role: true } }
        }
      });
      await tx.classChatReadReceipt.upsert({
        where: { subjectId_userId: { subjectId: current.subject.id, userId: current.user.id } },
        create: { subjectId: current.subject.id, userId: current.user.id, lastReadAt: readBoundary },
        update: { lastReadAt: readBoundary }
      });
      return message;
    });
  } catch (error) {
    if (attachment) {
      await getR2Client().send(new DeleteObjectCommand({
        Bucket: getR2BucketName(),
        Key: attachment.fileKey
      })).catch(() => undefined);
    }
    throw error;
  }

  if (!created) {
    if (attachment) {
      await getR2Client().send(new DeleteObjectCommand({
        Bucket: getR2BucketName(),
        Key: attachment.fileKey
      })).catch(() => undefined);
    }
    return reply({ error: "This class conversation is not available to your account." }, 404);
  }
  return reply({ message: serializeMessage(created) }, 201);
}
