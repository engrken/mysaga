export async function GET(request: Request, context: Context) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  const throttle = await checkAuthThrottle(request, `class-chat-read:${access.user.id}`, 120, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are refreshing messages too frequently. Please try again shortly." }, 429);

  const beforeId = new URL(request.url).searchParams.get("before");
  if (beforeId && beforeId.length > 64) return reply({ error: "The message history cursor is invalid." }, 400);

  const readBoundary = new Date();
  const page = await withClassChatAccessTransaction(subjectId, async tx => {
    let cursor: { id: string } | undefined;
    if (beforeId) {
      const cursorMessage = await tx.classChatMessage.findFirst({
        where: { id: beforeId, subjectId },
        select: { id: true }
      });
      if (!cursorMessage) return { invalidCursor: true as const };
      cursor = { id: cursorMessage.id };
    }

    const rows = await tx.classChatMessage.findMany({
      where: { subjectId },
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

    // Only the latest page advances the read receipt. Older-history requests must not
    // mark messages arriving while someone is browsing the history as read.
    if (!cursor) {
      await tx.classChatReadReceipt.upsert({
        where: { subjectId_userId: { subjectId, userId: access.user.id } },
        create: { subjectId, userId: access.user.id, lastReadAt: readBoundary },
        update: { lastReadAt: readBoundary }
      });
    }

    return {
      invalidCursor: false as const,
      messages: pageRows.reverse().map(serializeMessage),
      limit: PAGE_SIZE,
      hasMore,
      nextCursor: hasMore ? pageRows[pageRows.length - 1]?.id ?? null : null
    };
  });
  if (!page) return reply({ error: "This class conversation is not available to your account." }, 404);
  if (page.invalidCursor) return reply({ error: "This message history position is no longer available. Refresh the conversation." }, 400);

  return reply({
    messages: page.messages,
    currentUser: { id: access.user.id, role: access.user.role, fullName: access.user.fullName },
    limit: page.limit,
    hasMore: page.hasMore,
    nextCursor: page.nextCursor
  });
}

export async function POST(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) return reply({ error: "Cross-origin class-chat messages are not allowed." }, 403);
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  const throttle = await checkAuthThrottle(request, `class-chat-send:${access.user.id}`, 30, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "You are sending messages too quickly. Please wait before trying again." }, 429);
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_MESSAGE_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return reply({ error: tooLarge ? "The class message request is too large." : "Write a message of up to 4,000 characters or attach one file up to 5 MB." }, tooLarge ? 413 : 400);
  }
  const parsed = inputSchema.safeParse(rawBody);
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
  const created = await withClassChatAccessTransaction(subjectId, async tx => {
    const message = await tx.classChatMessage.create({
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
    await tx.classChatReadReceipt.upsert({
      where: { subjectId_userId: { subjectId, userId: access.user.id } },
      create: { subjectId, userId: access.user.id, lastReadAt: readBoundary },
      update: { lastReadAt: readBoundary }
    });
    return serializeMessage(message);
  });
  if (!created) return reply({ error: "This class conversation is not available to your account." }, 404);
  return reply({ message: created }, 201);
}
