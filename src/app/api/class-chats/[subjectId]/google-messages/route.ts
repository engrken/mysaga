import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { googleChatAccessToken, googleChatRequest } from "@/lib/google-chat";
import { googleChatStudentAccessToken } from "@/lib/google-chat-student";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const CHAT_MESSAGES_SCOPE = "https://www.googleapis.com/auth/chat.messages";

function isMessageResourceName(value: string) {
  const parts = value.split("/");
  return parts.length === 4 && parts[0] === "spaces" && Boolean(parts[1]) &&
    parts[2] === "messages" && Boolean(parts[3]);
}

function isReactionResourceName(value: string) {
  const parts = value.split("/");
  return parts.length === 6 && parts[0] === "spaces" && Boolean(parts[1]) &&
    parts[2] === "messages" && Boolean(parts[3]) && parts[4] === "reactions" && Boolean(parts[5]);
}

const messageNameSchema = z.string().trim().min(1).max(500).refine(isMessageResourceName);
const reactionNameSchema = z.string().trim().min(1).max(700).refine(isReactionResourceName);
const textSchema = z.string().trim().min(1).max(4000);
const emojiSchema = z.string().trim().min(1).max(16);

const createSchema = z.object({ action: z.literal("create"), text: textSchema });
const reactSchema = z.object({ action: z.literal("react"), messageName: messageNameSchema, emoji: emojiSchema });
const updateSchema = z.object({ messageName: messageNameSchema, text: textSchema });
const deleteMessageSchema = z.object({ action: z.literal("delete-message"), messageName: messageNameSchema });
const deleteReactionSchema = z.object({ action: z.literal("delete-reaction"), reactionName: reactionNameSchema });

type Context = { params: Promise<{ subjectId: string }> };
type ChatMessageResource = {
  name?: string;
  text?: string;
  createTime?: string;
  lastUpdateTime?: string;
  sender?: { name?: string; displayName?: string; type?: string; email?: string; avatarUrl?: string };
  thread?: { name?: string };
  cards?: unknown[];
  cardsV2?: unknown[];
  attachments?: Array<{ name?: string; contentName?: string }>;
};

function messageBelongsToSpace(name: string, spaceName: string) {
  return name.startsWith(spaceName + "/messages/") && isMessageResourceName(name);
}

function serializeMessage(message: ChatMessageResource, currentGoogleUser: string, currentGoogleEmail: string, canManageMessages: boolean) {
  const senderName = message.sender?.name ?? "";
  return {
    name: message.name ?? "",
    text: message.text ?? "",
    createTime: message.createTime ?? null,
    lastUpdateTime: message.lastUpdateTime ?? null,
    sender: {
      name: senderName,
      displayName: message.sender?.displayName ?? senderName.replace("users/", ""),
      type: message.sender?.type ?? "HUMAN",
      avatarUrl: message.sender?.avatarUrl ?? null
    },
    thread: message.thread?.name ? { name: message.thread.name } : null,
    cards: Array.isArray(message.cards) ? message.cards : [],
    cardsV2: Array.isArray(message.cardsV2) ? message.cardsV2 : [],
    attachments: Array.isArray(message.attachments) ? message.attachments.map(item => ({
      name: item.name ?? null,
      contentName: item.contentName ?? "Google Chat attachment"
    })) : [],
    canManage: canManageMessages && Boolean(senderName) && (senderName === currentGoogleUser || message.sender?.email?.toLowerCase() === currentGoogleEmail.toLowerCase())
  };
}

async function resolveContext(request: Request, subjectId: string, write = false) {
  const user = await getSession();
  if (!user || user.isDemo || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return { response: reply({ error: "Sign in with an authorized SAGA account to view this class Space." }, 401) } as const;
  }

  const subject = await prisma.subject.findFirst({
    where: user.role === "TEACHER"
      ? { id: subjectId, schoolId: user.schoolId, teacherId: user.id }
      : {
          id: subjectId,
          schoolId: user.schoolId,
          enrollments: {
            some: {
              OR: [
                { studentUserId: user.id },
                ...(user.studentNumber?.trim() ? [{
                  studentUserId: null,
                  studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const }
                }] : [])
              ]
            }
          }
        },
    select: {
      id: true,
      schoolId: true,
      teacherId: true,
      googleChatSpace: { select: { spaceName: true, displayName: true, spaceUri: true } }
    }
  });
  if (!subject) return { response: reply({ error: "This class Space is not available to your account." }, 404) } as const;
  if (!subject.googleChatSpace) return { response: reply({ error: "No Google Chat Space is linked to this class yet." }, 409) } as const;
  const connection = await prisma.googleChatConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: subject.teacherId } }
  });
  if (!connection) return { response: reply({ error: "The class teacher must connect Google Chat before this Space can be shown in SAGA." }, 409) } as const;

  const grantedScopes = new Set((connection.scopes ?? "").split(" ").filter(Boolean));
  if (!grantedScopes.has(CHAT_MESSAGES_SCOPE)) {
    return { response: reply({
      error: "Reconnect Google Chat and approve the new Google Chat messages permission before using this feed.",
      reconnectRequired: true
    }, 409) } as const;
  }

  const throttle = await checkAuthThrottle(
    request,
    "google-chat-messages:" + (write ? "write:" : "read:") + user.id,
    write ? 60 : 120,
    60_000,
    "identity"
  );
  if (!throttle.allowed) return { response: reply({ error: "Google Chat is being accessed too frequently. Please try again shortly." }, 429) } as const;

  const teacherToken = await googleChatAccessToken(connection);
  const spaceName = subject.googleChatSpace.spaceName;
  const studentConnection = user.role === "STUDENT"
    ? await prisma.googleChatStudentConnection.findUnique({
        where: { schoolId_studentId: { schoolId: user.schoolId, studentId: user.id } }
      })
    : null;
  const studentScopes = new Set((studentConnection?.scopes ?? "").split(/\\s+/).filter(Boolean));
  const studentChatConnected = Boolean(
    studentConnection &&
    studentScopes.has(CHAT_MESSAGES_SCOPE) &&
    studentConnection.googleEmail.trim().toLowerCase() === user.email.trim().toLowerCase()
  );
  if (write && user.role === "STUDENT" && !studentChatConnected) {
    return { response: reply({
      error: "Connect your own verified Google Chat account in SAGA before sending, editing, or deleting messages.",
      studentConnectionRequired: true
    }, 409) } as const;
  }
  const token = write && user.role === "STUDENT" && studentConnection
    ? await googleChatStudentAccessToken(studentConnection)
    : teacherToken;
  const chatAccountEmail = (user.role === "STUDENT" ? user.email : connection.googleEmail).trim().toLowerCase();
  let currentGoogleUser = "";
  try {
    const membership = await googleChatRequest<{
      state?: string;
      member?: { name?: string };
    }>(
      teacherToken,
      spaceName + "/members/" + encodeURIComponent(chatAccountEmail)
    );
    if (membership.state !== "JOINED") {
      return { response: reply({
        error: user.role === "STUDENT"
          ? membership.state === "INVITED"
            ? "Accept the Google Chat invitation for this class before viewing its Google Chat messages in SAGA."
            : "Your Google account is not an active member of this class Space."
          : "The connected teacher Google account must be a joined member of the linked Space to load its messages."
      }, 403) } as const;
    }
    currentGoogleUser = membership.member?.name ?? "";
    if (!currentGoogleUser.startsWith("users/")) {
      return { response: reply({ error: user.role === "STUDENT"
        ? "Google Chat did not return your member identity. Reconnect your Google Chat account and try again."
        : "Google Chat did not return the connected member's identity. Reconnect the teacher's Google account and try again." }, 502) } as const;
    }
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    if (status === 404 || status === 403) {
      return { response: reply({
        error: user.role === "STUDENT"
          ? "Your Google account must join the linked class Space before its messages can be shown here."
          : "The connected teacher Google account must join the linked class Space before its messages can be shown here."
      }, 403) } as const;
    }
    throw error;
  }

  return {
    user,
    connection,
    token,
    teacherToken,
    spaceName,
    currentGoogleUser,
    currentGoogleEmail: user.role === "STUDENT" ? user.email.trim().toLowerCase() : connection.googleEmail.toLowerCase(),
    canManageMessages: user.role === "TEACHER" || studentChatConnected,
    canSendMessages: user.role === "TEACHER" || studentChatConnected,
    space: subject.googleChatSpace
  } as const;
}

function googleError(error: unknown, fallback: string, role?: "TEACHER" | "STUDENT") {
  const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
  const message = error instanceof Error ? error.message : fallback;
  if (status === 401 || status === 403) {
    return reply({ error: role === "STUDENT"
      ? "Google Chat did not authorize this operation. Reconnect your own Google Chat account and confirm that it can access this Space."
      : "Google Chat did not authorize this operation. Reconnect the teacher's Google account and confirm that the account can access this Space." }, 502);
  }
  if (status === 404 || status === 410) {
    return reply({ error: "The Google Chat message or linked Space is no longer available. Refresh the Space link and try again." }, 404);
  }
  if (status === 429) return reply({ error: "Google Chat is temporarily rate-limiting requests. Please try again shortly." }, 429);
  return reply({ error: message || fallback }, 502);
}

async function verifyOwnsMessage(context: {
  token: string;
  spaceName: string;
  currentGoogleUser: string;
  currentGoogleEmail: string;
}, name: string) {
  if (!messageBelongsToSpace(name, context.spaceName)) {
    return { ok: false as const, response: reply({ error: "The message does not belong to this class Space." }, 400) };
  }
  const message = await googleChatRequest<ChatMessageResource>(context.token, name);
  if (!message.sender?.name || (message.sender.name !== context.currentGoogleUser && message.sender.email?.toLowerCase() !== context.currentGoogleEmail)) {
    return { ok: false as const, response: reply({
      error: "For safety, SAGA only lets you edit or delete messages sent by your own connected Google account. Other participants' messages must be managed by their author."
    }, 403) };
  }
  return { ok: true as const, message };
}

export async function GET(request: Request, context: Context) {
  const { subjectId } = await context.params;
  try {
    const resolved = await resolveContext(request, subjectId);
    if ("response" in resolved) return resolved.response;
    const url = new URL(request.url);
    const reactionsFor = url.searchParams.get("reactionsFor");

    if (reactionsFor) {
      const parsedName = messageNameSchema.safeParse(reactionsFor);
      if (!parsedName.success || !messageBelongsToSpace(parsedName.data, resolved.spaceName)) {
        return reply({ error: "The selected message is not part of this class Space." }, 400);
      }
      const allReactions: Array<{ name?: string; user?: { name?: string; displayName?: string; email?: string }; emoji?: { unicode?: string } }> = [];
      let reactionPageToken: string | null = null;
      for (let page = 0; page < 5; page++) {
        const params = new URLSearchParams({ pageSize: "100" });
        if (reactionPageToken) params.set("pageToken", reactionPageToken);
        const pageData = await googleChatRequest<{
          reactions?: Array<{ name?: string; user?: { name?: string; displayName?: string; email?: string }; emoji?: { unicode?: string } }>;
          nextPageToken?: string;
        }>(resolved.token, parsedName.data + "/reactions?" + params.toString());
        allReactions.push(...(pageData.reactions ?? []));
        reactionPageToken = pageData.nextPageToken ?? null;
        if (!reactionPageToken) break;
      }
      return reply({
        reactions: allReactions.map(reaction => ({
          name: reaction.name ?? "",
          user: { name: reaction.user?.name ?? "", displayName: reaction.user?.displayName ?? null },
          emoji: reaction.emoji?.unicode ?? "",
          ownedByCurrentUser: reaction.user?.name === resolved.currentGoogleUser || reaction.user?.email?.toLowerCase() === resolved.currentGoogleEmail
        })),
      });
    }

    const eventsSince = url.searchParams.get("eventsSince");
    if (eventsSince) {
      const since = new Date(eventsSince);
      const now = new Date();
      if (
        Number.isNaN(since.getTime()) ||
        since.getTime() < now.getTime() - 28 * 24 * 60 * 60 * 1000 ||
        since.getTime() > now.getTime() + 60_000
      ) {
        return reply({ error: "The live-update cursor is invalid or has expired. Reload the conversation." }, 400);
      }
      const checkedAt = now.toISOString();
      const eventParams = new URLSearchParams({
        pageSize: "100",
        filter: 'startTime="' + since.toISOString() + '" AND (' +
          'eventTypes:"google.workspace.chat.message.v1.created" OR ' +
          'eventTypes:"google.workspace.chat.message.v1.updated" OR ' +
          'eventTypes:"google.workspace.chat.message.v1.deleted")'
      });
      const eventsPageToken = url.searchParams.get("eventsPageToken");
      if (eventsPageToken) {
        if (eventsPageToken.length > 2000 || eventsPageToken.includes("\r") || eventsPageToken.includes("\n")) {
          return reply({ error: "The live-update page token is invalid." }, 400);
        }
        eventParams.set("pageToken", eventsPageToken);
      }
      const page = await googleChatRequest<{
        spaceEvents?: Array<{
          eventTime?: string;
          eventType?: string;
          messageCreatedEventData?: { message?: ChatMessageResource };
          messageUpdatedEventData?: { message?: ChatMessageResource };
          messageDeletedEventData?: { message?: ChatMessageResource };
          messageBatchCreatedEventData?: { messages?: Array<{ message?: ChatMessageResource }> };
          messageBatchUpdatedEventData?: { messages?: Array<{ message?: ChatMessageResource }> };
          messageBatchDeletedEventData?: { messages?: Array<{ message?: ChatMessageResource }> };
        }>;
        nextPageToken?: string;
      }>(resolved.token, resolved.spaceName + "/spaceEvents?" + eventParams.toString());

      const changes: Array<{
        type: "created" | "updated" | "deleted";
        name: string;
        eventTime: string | null;
        message: ReturnType<typeof serializeMessage> | null;
      }> = [];
      for (const event of page.spaceEvents ?? []) {
        const eventType = (event.eventType ?? "").toLowerCase();
        const type: "created" | "updated" | "deleted" =
          eventType.includes("deleted") ? "deleted" : eventType.includes("updated") ? "updated" : "created";
        const data = type === "created"
          ? event.messageCreatedEventData?.message
          : type === "updated"
            ? event.messageUpdatedEventData?.message
            : event.messageDeletedEventData?.message;
        const batch = type === "created"
          ? event.messageBatchCreatedEventData?.messages
          : type === "updated"
            ? event.messageBatchUpdatedEventData?.messages
            : event.messageBatchDeletedEventData?.messages;
        const resources = [data, ...(batch ?? []).map(item => item.message)].filter(
          (message): message is ChatMessageResource => Boolean(message?.name && messageBelongsToSpace(message.name, resolved.spaceName))
        );
        for (const message of resources) {
          changes.push({
            type,
            name: message.name ?? "",
            eventTime: event.eventTime ?? null,
            message: type === "deleted" ? null : serializeMessage(
              message,
              resolved.currentGoogleUser,
              resolved.currentGoogleEmail,
              resolved.canManageMessages
            )
          });
        }
      }

      return reply({
        events: changes,
        nextPageToken: page.nextPageToken ?? null,
        checkedAt,
        currentGoogleUser: resolved.currentGoogleUser
      });
    }

    const pageToken = url.searchParams.get("pageToken");
    if (pageToken && (pageToken.length > 2000 || pageToken.includes("\r") || pageToken.includes("\n"))) {
      return reply({ error: "The Google Chat history cursor is invalid." }, 400);
    }
    const params = new URLSearchParams({ pageSize: "25", orderBy: "createTime DESC" });
    if (pageToken) params.set("pageToken", pageToken);
    const checkedAt = new Date().toISOString();
    const data = await googleChatRequest<{ messages?: ChatMessageResource[]; nextPageToken?: string }>(
      resolved.token,
      resolved.spaceName + "/messages?" + params.toString()
    );
    const messages = (data.messages ?? []).map(message => serializeMessage(
      message,
      resolved.currentGoogleUser,
      resolved.currentGoogleEmail,
      resolved.canManageMessages
    )).reverse();
    return reply({
      messages,
      nextPageToken: data.nextPageToken ?? null,
      space: { displayName: resolved.space.displayName, spaceUri: resolved.space.spaceUri },
      currentUserRole: resolved.user.role,
      currentGoogleUser: resolved.currentGoogleUser,
      canSendMessages: resolved.canSendMessages,
      checkedAt,
    });
  } catch (error) {
    const user = await getSession();
    return googleError(error, "Could not load messages from the linked Google Chat Space.", user?.role);
  }
}

export async function POST(request: Request, context: Context) {
  const { subjectId } = await context.params;
  try {
    const resolved = await resolveContext(request, subjectId, true);
    if ("response" in resolved) return resolved.response;
    const body = await request.json().catch(() => null);
    const create = createSchema.safeParse(body);
    if (create.success) {
      const result = await googleChatRequest<ChatMessageResource>(
        resolved.token,
        resolved.spaceName + "/messages",
        { method: "POST", body: JSON.stringify({ text: create.data.text }) }
      );
      return reply({ message: serializeMessage(result, resolved.currentGoogleUser, resolved.currentGoogleEmail, resolved.canManageMessages) }, 201);
    }
    const reaction = reactSchema.safeParse(body);
    if (reaction.success) {
      if (resolved.user.role !== "TEACHER") {
        return reply({ error: "Message reactions can be managed by the class teacher in SAGA." }, 403);
      }
      if (!messageBelongsToSpace(reaction.data.messageName, resolved.spaceName)) {
        return reply({ error: "The selected message is not part of this class Space." }, 400);
      }
      const result = await googleChatRequest<{ name?: string; emoji?: { unicode?: string }; user?: { name?: string } }>(
        resolved.token,
        reaction.data.messageName + "/reactions",
        { method: "POST", body: JSON.stringify({ emoji: { unicode: reaction.data.emoji } }) }
      );
      return reply({
        reaction: {
          name: result.name ?? "",
          emoji: result.emoji?.unicode ?? reaction.data.emoji,
          user: { name: result.user?.name ?? resolved.currentGoogleUser, displayName: null },
          ownedByCurrentUser: true
        }
      }, 201);
    }
    return reply({ error: "Choose a valid text-message or reaction action." }, 400);
  } catch (error) {
    const user = await getSession();
    return googleError(error, "Could not complete the Google Chat action.", user?.role);
  }
}

export async function PATCH(request: Request, context: Context) {
  const { subjectId } = await context.params;
  try {
    const resolved = await resolveContext(request, subjectId, true);
    if ("response" in resolved) return resolved.response;
    const parsed = updateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return reply({ error: "Write an updated message of up to 4,000 characters." }, 400);
    const verified = await verifyOwnsMessage(resolved, parsed.data.messageName);
    if (!verified.ok) return verified.response;
    const updated = await googleChatRequest<ChatMessageResource>(
      resolved.token,
      parsed.data.messageName + "?updateMask=text",
      { method: "PATCH", body: JSON.stringify({ name: parsed.data.messageName, text: parsed.data.text }) }
    );
    return reply({ message: serializeMessage(updated, resolved.currentGoogleUser, resolved.currentGoogleEmail, resolved.canManageMessages) });
  } catch (error) {
    const user = await getSession();
    return googleError(error, "Could not update the Google Chat message.", user?.role);
  }
}

export async function DELETE(request: Request, context: Context) {
  const { subjectId } = await context.params;
  try {
    const resolved = await resolveContext(request, subjectId, true);
    if ("response" in resolved) return resolved.response;
    const body = await request.json().catch(() => null);
    const deleteMessage = deleteMessageSchema.safeParse(body);
    if (deleteMessage.success) {
      const verified = await verifyOwnsMessage(resolved, deleteMessage.data.messageName);
      if (!verified.ok) return verified.response;
      await googleChatRequest<unknown>(resolved.token, deleteMessage.data.messageName, { method: "DELETE" });
      return reply({ ok: true, deleted: "message" });
    }

    const deleteReaction = deleteReactionSchema.safeParse(body);
    if (deleteReaction.success) {
      if (resolved.user.role !== "TEACHER") {
        return reply({ error: "Message reactions can be managed by the class teacher in SAGA." }, 403);
      }
      const reactionName = deleteReaction.data.reactionName;
      const messageName = reactionName.split("/reactions/")[0];
      if (!messageBelongsToSpace(messageName, resolved.spaceName)) {
        return reply({ error: "The reaction does not belong to this class Space." }, 400);
      }
      let reactionPageToken: string | null = null;
      let ownedReaction = false;
      for (let page = 0; page < 5; page++) {
        const params = new URLSearchParams({ pageSize: "100" });
        if (reactionPageToken) params.set("pageToken", reactionPageToken);
        const listed = await googleChatRequest<{
          reactions?: Array<{ name?: string; user?: { name?: string; email?: string } }>;
          nextPageToken?: string;
        }>(resolved.token, messageName + "/reactions?" + params.toString());
        ownedReaction = (listed.reactions ?? []).some(item =>
          item.name === reactionName && (item.user?.name === resolved.currentGoogleUser || item.user?.email?.toLowerCase() === resolved.currentGoogleEmail)
        );
        reactionPageToken = listed.nextPageToken ?? null;
        if (ownedReaction || !reactionPageToken) break;
      }
      if (!ownedReaction) {
        return reply({ error: "SAGA can remove only reactions created by the connected teacher account. Other participants can remove their own reactions in Google Chat." }, 403);
      }
      await googleChatRequest<unknown>(resolved.token, reactionName, { method: "DELETE" });
      return reply({ ok: true, deleted: "reaction" });
    }

    return reply({ error: "Choose a valid message or reaction to delete." }, 400);
  } catch (error) {
    const user = await getSession();
    return googleError(error, "Could not delete the Google Chat resource.", user?.role);
  }
}
