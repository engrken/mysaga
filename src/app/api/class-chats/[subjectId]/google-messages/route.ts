import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { googleChatAccessToken, googleChatRequest } from "@/lib/google-chat";
import { googleChatStudentAccessToken } from "@/lib/google-chat-student";
import { GOOGLE_CHAT_SCOPE, hasGoogleChatScopes } from "@/lib/google-chat-scopes";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const bodySchema = z.object({ text: z.string().trim().min(1).max(4000) });

type Context = { params: Promise<{ subjectId: string }> };

export async function POST(request: Request, context: Context) {
  const { subjectId } = await context.params;
  const user = await getSession();
  if (!user || user.isDemo || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return reply({ error: "Sign in with an authorized SAGA account to send a class message." }, 401);
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Write a text message of up to 4,000 characters." }, 400);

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
      teacherId: true,
      googleChatSpace: { select: { spaceName: true } }
    }
  });
  if (!subject) return reply({ error: "This class Space is not available to your account." }, 404);
  if (!subject.googleChatSpace) return reply({ error: "No Google Chat Space is linked to this class." }, 409);

  const teacherConnection = await prisma.googleChatConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: subject.teacherId } }
  });
  if (!teacherConnection) return reply({ error: "The class teacher must connect Google Chat before messages can be sent." }, 409);
  if (!hasGoogleChatScopes(teacherConnection.scopes, [GOOGLE_CHAT_SCOPE.memberships])) {
    return reply({ error: "The teacher must reconnect Google Chat and approve the class-membership permission." , reconnectRequired: true }, 409);
  }

  const throttle = await checkAuthThrottle(
    request,
    "google-chat-message-create:" + user.id,
    60,
    60_000,
    "identity"
  );
  if (!throttle.allowed) return reply({ error: "Google Chat is being accessed too frequently. Please try again shortly." }, 429);

  try {
    const teacherToken = await googleChatAccessToken(teacherConnection);
    const memberEmail = (user.role === "STUDENT" ? user.email : teacherConnection.googleEmail).trim().toLowerCase();
    const membership = await googleChatRequest<{ state?: string }>(
      teacherToken,
      subject.googleChatSpace.spaceName + "/members/" + encodeURIComponent(memberEmail)
    );
    if (membership.state !== "JOINED") {
      return reply({
        error: user.role === "STUDENT"
          ? "Accept the Google Chat invitation and join this class Space before sending a message."
          : "The connected teacher Google account must be a joined member of the linked class Space."
      }, 403);
    }

    let senderToken = teacherToken;
    if (user.role === "STUDENT") {
      const studentConnection = await prisma.googleChatStudentConnection.findUnique({
        where: { schoolId_studentId: { schoolId: user.schoolId, studentId: user.id } }
      });
      const studentConnected = Boolean(
        studentConnection &&
        hasGoogleChatScopes(studentConnection.scopes, [GOOGLE_CHAT_SCOPE.messagesCreate]) &&
        studentConnection.googleEmail.trim().toLowerCase() === user.email.trim().toLowerCase()
      );
      if (!studentConnection || !studentConnected) {
        return reply({
          error: "Connect your own verified Google account with the approved message-creation permission before sending.",
          studentConnectionRequired: true
        }, 409);
      }
      senderToken = await googleChatStudentAccessToken(studentConnection);
    } else if (!hasGoogleChatScopes(teacherConnection.scopes, [GOOGLE_CHAT_SCOPE.messagesCreate])) {
      return reply({ error: "Reconnect the teacher Google account and approve the message-creation permission.", reconnectRequired: true }, 409);
    }

    await googleChatRequest<unknown>(
      senderToken,
      subject.googleChatSpace.spaceName + "/messages",
      { method: "POST", body: JSON.stringify({ text: parsed.data.text }) }
    );

    return reply({ sent: true, sentAt: new Date().toISOString() }, 201);
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    if (status === 401 || status === 403) {
      return reply({
        error: user.role === "STUDENT"
          ? "Google Chat did not authorize message creation. Confirm that your connected account has joined this Space, then reconnect if needed."
          : "Google Chat did not authorize message creation. Reconnect the teacher account and confirm access to the linked Space."
      }, 502);
    }
    if (status === 404 || status === 410) return reply({ error: "The linked Google Chat Space is no longer available." }, 404);
    if (status === 429) return reply({ error: "Google Chat is temporarily rate-limiting requests. Please try again shortly." }, 429);
    return reply({ error: error instanceof Error ? error.message : "Could not send the Google Chat message." }, 502);
  }
}
