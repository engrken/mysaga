import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { CHAT_MESSAGES_MANAGE_SCOPE, CHAT_MESSAGES_READ_SCOPE, googleChatAccessToken, googleChatRequest } from "@/lib/google-chat";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const hasMessageReadScope = (scopes: Set<string>) =>
  scopes.has(CHAT_MESSAGES_READ_SCOPE) || scopes.has(CHAT_MESSAGES_MANAGE_SCOPE);

const bodySchema = z.object({
  subjectIds: z.array(z.string().trim().min(1).max(128)).min(1).max(50),
  cursors: z.record(z.string(), z.object({
    since: z.string().min(20).max(40),
    endTime: z.string().min(20).max(40).optional(),
    pageToken: z.string().max(2000).optional()
  })).optional().default({})
});

type ChatMessageResource = {
  name?: string;
  text?: string;
  createTime?: string;
  sender?: { name?: string; displayName?: string; email?: string };
};
type SpaceEvent = {
  eventTime?: string;
  eventType?: string;
  messageCreatedEventData?: { message?: ChatMessageResource };
  messageUpdatedEventData?: { message?: ChatMessageResource };
  messageDeletedEventData?: { message?: ChatMessageResource };
  messageBatchCreatedEventData?: { messages?: Array<{ message?: ChatMessageResource }> };
  messageBatchUpdatedEventData?: { messages?: Array<{ message?: ChatMessageResource }> };
  messageBatchDeletedEventData?: { messages?: Array<{ message?: ChatMessageResource }> };
};

function validMessageName(value: string, spaceName: string) {
  const parts = value.split("/");
  return value.startsWith(spaceName + "/messages/") &&
    parts.length === 4 && parts[0] === "spaces" && parts[2] === "messages" && Boolean(parts[3]);
}

function extractEvents(page: { spaceEvents?: SpaceEvent[] }, spaceName: string) {
  const events: Array<{
    type: "created" | "updated" | "deleted";
    name: string;
    eventTime: string | null;
    text: string;
    senderName: string;
    senderDisplayName: string;
    createTime: string | null;
  }> = [];

  for (const event of page.spaceEvents ?? []) {
    const eventType = (event.eventType ?? "").toLowerCase();
    const type: "created" | "updated" | "deleted" =
      eventType.includes("deleted") ? "deleted" : eventType.includes("updated") ? "updated" : "created";
    const single = type === "created"
      ? event.messageCreatedEventData?.message
      : type === "updated"
        ? event.messageUpdatedEventData?.message
        : event.messageDeletedEventData?.message;
    const batch = type === "created"
      ? event.messageBatchCreatedEventData?.messages
      : type === "updated"
        ? event.messageBatchUpdatedEventData?.messages
        : event.messageBatchDeletedEventData?.messages;
    const messages = [single, ...(batch ?? []).map(item => item.message)].filter(
      (message): message is ChatMessageResource => Boolean(message?.name && validMessageName(message.name, spaceName))
    );
    for (const message of messages) {
      events.push({
        type,
        name: message.name ?? "",
        eventTime: event.eventTime ?? null,
        text: type === "deleted" ? "" : (message.text ?? ""),
        senderName: message.sender?.name ?? "",
        senderDisplayName: message.sender?.displayName ?? "Google Chat member",
        createTime: message.createTime ?? null
      });
    }
  }
  return events;
}

async function mapInBatches<T, R>(
  items: T[],
  batchSize: number,
  mapItem: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let offset = 0; offset < items.length; offset += batchSize) {
    const batch = await Promise.all(items.slice(offset, offset + batchSize).map(mapItem));
    results.push(...batch);
  }
  return results;
}

export async function POST(request: Request) {
  const user = await getSession();
  if (!user || user.isDemo || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return reply({ error: "Sign in with an authorized SAGA account to synchronize class conversations." }, 401);
  }

  const throttle = await checkAuthThrottle(
    request,
    "google-chat-live-inbox:" + user.id,
    90,
    60_000,
    "identity"
  );
  if (!throttle.allowed) {
    return reply({ error: "Class Chat synchronization is temporarily rate-limited. Please try again shortly." }, 429);
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return reply({ error: "Provide between 1 and 50 authorized classes to synchronize." }, 400);
  }
  const subjectIds = [...new Set(parsed.data.subjectIds)];
  const cursors = parsed.data.cursors;

  const where = user.role === "TEACHER"
    ? { id: { in: subjectIds }, schoolId: user.schoolId, teacherId: user.id }
    : {
        id: { in: subjectIds },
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
      };

  const subjects = await prisma.subject.findMany({
    where,
    select: {
      id: true,
      teacherId: true,
      googleChatSpace: { select: { spaceName: true } }
    }
  });
  const linkedSubjects = subjects.filter(item => Boolean(item.googleChatSpace));
  const teacherIds = [...new Set(linkedSubjects.map(item => item.teacherId))];
  const connections = await prisma.googleChatConnection.findMany({
    where: { schoolId: user.schoolId, teacherId: { in: teacherIds } }
  });
  const connectionByTeacher = new Map(connections.map(connection => [connection.teacherId, connection]));
  const teacherTokens = new Map<string, Promise<string>>();
  const getTeacherToken = (teacherId: string, connection: (typeof connections)[number]) => {
    const cached = teacherTokens.get(teacherId);
    if (cached) return cached;
    const pending = googleChatAccessToken(connection);
    teacherTokens.set(teacherId, pending);
    return pending;
  };
  const checkedAt = new Date().toISOString();

  const updates = await mapInBatches(linkedSubjects, 6, async subject => {
    const spaceName = subject.googleChatSpace?.spaceName;
    if (!spaceName) return null;
    const connection = connectionByTeacher.get(subject.teacherId);
    if (!connection) {
      return { subjectId: subject.id, events: [], checkedAt, error: "The class teacher has not connected Google Chat." };
    }
    if (!hasMessageReadScope(new Set(connection.scopes.split(/\s+/).filter(Boolean)))) {
      return { subjectId: subject.id, events: [], checkedAt, error: "The class teacher must reconnect Google Chat to approve message access." };
    }

    let membershipVerified = false;
    try {
      const token = await getTeacherToken(subject.teacherId, connection);
      const memberEmail = (user.role === "STUDENT" ? user.email : connection.googleEmail).trim().toLowerCase();
      const membership = await googleChatRequest<{ state?: string; member?: { name?: string } }>(
        token,
        spaceName + "/members/" + encodeURIComponent(memberEmail)
      );
      if (membership.state !== "JOINED" || !membership.member?.name?.startsWith("users/")) {
        return {
          subjectId: subject.id,
          events: [],
          checkedAt,
          membershipRequired: true,
          membershipState: membership.state ?? "NOT_A_MEMBER"
        };
      }
      membershipVerified = true;

      const cursor = cursors[subject.id];
      const defaultSince = new Date(Date.now() - 30_000).toISOString();
      const since = cursor?.since ?? defaultSince;
      const sinceDate = new Date(since);
      if (cursor?.pageToken && !cursor.endTime) {
        return { subjectId: subject.id, events: [], checkedAt, cursorExpired: true };
      }
      const endTime = cursor?.pageToken ? cursor.endTime! : new Date().toISOString();
      const endDate = new Date(endTime);
      const nowDate = new Date();
      if (
        Number.isNaN(sinceDate.getTime()) ||
        Number.isNaN(endDate.getTime()) ||
        sinceDate.getTime() < nowDate.getTime() - 28 * 24 * 60 * 60 * 1000 ||
        sinceDate.getTime() >= endDate.getTime() ||
        endDate.getTime() > nowDate.getTime() + 60_000
      ) {
        return { subjectId: subject.id, events: [], checkedAt, cursorExpired: true };
      }

      const params = new URLSearchParams({
        pageSize: "100",
        filter: 'startTime="' + sinceDate.toISOString() + '" AND endTime="' + endDate.toISOString() + '" AND (' +
          'eventTypes:"google.workspace.chat.message.v1.created" OR ' +
          'eventTypes:"google.workspace.chat.message.v1.updated" OR ' +
          'eventTypes:"google.workspace.chat.message.v1.deleted")'
      });
      if (cursor?.pageToken) params.set("pageToken", cursor.pageToken);
      const page = await googleChatRequest<{ spaceEvents?: SpaceEvent[]; nextPageToken?: string }>(
        token,
        spaceName + "/spaceEvents?" + params.toString()
      );
      return {
        subjectId: subject.id,
        events: extractEvents(page, spaceName),
        nextPageToken: page.nextPageToken ?? null,
        checkedAt,
        cursorTime: endDate.toISOString(),
        currentGoogleUser: membership.member.name
      };
    } catch (error) {
      const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
      if (!membershipVerified && (status === 403 || status === 404)) {
        return {
          subjectId: subject.id,
          events: [],
          checkedAt,
          membershipRequired: true,
          membershipState: "NOT_A_MEMBER"
        };
      }
      return {
        subjectId: subject.id,
        events: [],
        checkedAt,
        error: status === 429
          ? "Google Chat is temporarily rate-limiting updates."
          : "This class Space could not be synchronized just now."
      };
    }
  });

  return reply({
    updates: updates.filter((item): item is NonNullable<typeof item> => Boolean(item)),
    checkedAt
  });
}
