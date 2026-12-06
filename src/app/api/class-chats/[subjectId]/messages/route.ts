import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess } from "@/lib/class-chat-access";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const attachmentSchema = z.object({
  fileKey: z.string().trim().min(1).max(900),
  fileName: z.string().trim().min(1).max(180),
  fileSize: z.number().int().min(1).max(5 * 1024 * 1024),
  mimeType: z.string().trim().min(1).max(255).regex(/^[a-z0-9][a-z0-9.+_\-]*\/[a-z0-9][a-z0-9.+_\-]*$/i)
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

export async function GET(_request: Request, context: Context) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  // Capture the read boundary before fetching. Messages created after this point stay unread
  // even if they arrive while the query or receipt update is in flight.
  const readBoundary = new Date();
  const rows = await prisma.classChatMessage.findMany({
    where: { subjectId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      id: true, text: true, createdAt: true, fileName: true, fileSize: true, mimeType: true,
      author: { select: { id: true, fullName: true, role: true } }
    }
  });
  await prisma.classChatReadReceipt.upsert({
    where: { subjectId_userId: { subjectId, userId: access.user.id } },
    create: { subjectId, userId: access.user.id, lastReadAt: readBoundary },
    update: { lastReadAt: readBoundary }
  });

  return reply({
    messages: rows.reverse().map(serializeMessage),
    currentUser: { id: access.user.id, role: access.user.role, fullName: access.user.fullName },
    limit: 100
  });
}

export async function POST(request: Request, context: Context) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Write a message of up to 4,000 characters or attach one file up to 5 MB." }, 400);
  const { text, attachment } = parsed.data;
  if (!text && !attachment) return reply({ error: "Write a message or attach a file before sending." }, 400);

  if (attachment) {
    const expectedPrefix = `class-chat-messages/${subjectId}/${access.user.id}/`;
    if (!attachment.fileKey.startsWith(expectedPrefix) || attachment.fileKey.includes("..") || attachment.fileKey.includes("\\")) {
      return reply({ error: "The selected attachment is not valid for this conversation." }, 400);
    }
    try {
      const head = await getR2Client().send(new HeadObjectCommand({
        Bucket: getR2BucketName(),
        Key: attachment.fileKey
      }));
      if (head.ContentLength !== attachment.fileSize || (head.ContentType && head.ContentType !== attachment.mimeType)) {
        return reply({ error: "The uploaded attachment could not be verified. Please attach it again." }, 400);
      }
    } catch {
      return reply({ error: "The uploaded attachment is unavailable. Please attach it again." }, 400);
    }
  }

  const created = await prisma.classChatMessage.create({
    data: {
      subjectId,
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
  await prisma.classChatReadReceipt.upsert({
    where: { subjectId_userId: { subjectId, userId: access.user.id } },
    create: { subjectId, userId: access.user.id, lastReadAt: new Date() },
    update: { lastReadAt: new Date() }
  });
  return reply({ message: serializeMessage(created) }, 201);
}
