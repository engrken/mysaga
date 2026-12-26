import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess, findClassChatSubjectInTransaction } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { isAllowedClassChatMimeType, resolveClassChatMimeType } from "@/lib/class-chat-files";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const PAGE_SIZE = 50;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const attachmentSchema = z.object({
  fileKey: z.string().trim().min(1).max(900),
  fileName: z.string().trim().min(1).max(180),
  fileSize: z.number().int().min(1).max(5 * 1024 * 1024),
  mimeType: z.string().trim().min(1).max(255).regex(/^[a-z0-9][a-z0-9.+_\-]*\/[a-z0-9][a-z0-9.+_\-]*$/i).refine(isAllowedClassChatMimeType)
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

  // Only the latest page advances the read receipt. Older-history requests must not
  // mark messages arriving while someone is browsing the history as read.
  const readBoundary = new Date();
  const loaded = await withSchoolPrincipalContextTransaction({
    id: access.user.id,
    schoolId: access.user.schoolId,
    role: access.user.role,
    isDemo: access.user.isDemo
  }, async tx => {
    const subject = await findClassChatSubjectInTransaction(tx, access.user, subjectId);
    if (!subject) return { kind: "unavailable" as const };

    let cursor: { id: string } | undefined;
    if (beforeId) {
      const cursorMessage = await tx.classChatMessage.findFirst({
        where: { id: beforeId, subjectId: subject.id },
        select: { id: true }
      });
      if (!cursorMessage) return { kind: "cursor-invalid" as const };
      cursor = { id: cursorMessage.id };
    }

    const rows = await tx.classChatMessage.findMany({
      where: { subjectId: subject.id },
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
        where: { subjectId_userId: { subjectId: subject.id, userId: access.user.id } },
        create: { subjectId: subject.id, userId: access.user.id, lastReadAt: readBoundary },
        update: { lastReadAt: readBoundary }
      });
    }

    return {
      kind: "data" as const,
      messages: pageRows.reverse().map(serializeMessage),
      hasMore,
      nextCursor: hasMore ? pageRows[pageRows.length - 1]?.id ?? null : null
    };
  }).then(result => ({ kind: "data" as const, result })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });

  if (loaded.kind === "unauthorized") {
    return reply({ error: "This class conversation is not available to your account." }, 404);
  }
  if (loaded.result.kind === "unavailable") {
    return reply({ error: "This class conversation is not available to your account." }, 404);
  }
  if (loaded.result.kind === "cursor-invalid") {
    return reply({ error: "This message history position is no longer available. Refresh the conversation." }, 400);
  }

  return reply({
    messages: loaded.result.messages,
    currentUser: { id: access.user.id, role: access.user.role, fullName: access.user.fullName },
    limit: PAGE_SIZE,
    hasMore: loaded.result.hasMore,
    nextCursor: loaded.result.nextCursor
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
  const created = await withSchoolPrincipalContextTransaction({
    id: access.user.id,
    schoolId: access.user.schoolId,
    role: access.user.role,
    isDemo: access.user.isDemo
  }, async tx => {
    const subject = await findClassChatSubjectInTransaction(tx, access.user, subjectId);
    if (!subject) return { kind: "unavailable" as const };
    const message = await tx.classChatMessage.create({
      data: {
        subjectId: subject.id,
        authorId: access.user.id,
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
      where: { subjectId_userId: { subjectId: subject.id, userId: access.user.id } },
      create: { subjectId: subject.id, userId: access.user.id, lastReadAt: readBoundary },
      update: { lastReadAt: readBoundary }
    });
    return { kind: "created" as const, message };
  }).then(result => ({ kind: "data" as const, result })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (created.kind === "unauthorized") {
    return reply({ error: "This class conversation is not available to your account." }, 404);
  }
  if (created.result.kind === "unavailable") {
    return reply({ error: "This class conversation is not available to your account." }, 404);
  }
  return reply({ message: serializeMessage(created.result.message) }, 201);
}
