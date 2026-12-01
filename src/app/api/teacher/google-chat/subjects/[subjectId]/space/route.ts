import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getLiveGoogleChatSpace, googleChatAccessToken, googleChatRequest } from "@/lib/google-chat";

export const runtime = "nodejs";
type Context = { params: Promise<{ subjectId: string }> };
const schema = z.object({ displayName: z.string().trim().min(1).max(100).optional(), spaceName: z.string().regex(/^spaces\/[A-Za-z0-9_-]+$/).optional() });

export async function GET(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const subject = await prisma.subject.findFirst({
    where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
    select: { googleChatSpace: { select: { spaceName: true, displayName: true, spaceUri: true, externalUserAllowed: true, createdAt: true } } }
  });
  if (!subject) return NextResponse.json({ error: "Class not found." }, { status: 404 });
  const linkedSpace = subject.googleChatSpace;
  if (!linkedSpace) {
    return NextResponse.json({ space: null, checked: true }, { headers: { "Cache-Control": "private, no-store" } });
  }

  const connection = await prisma.googleChatConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
  });
  // Keep the saved link visible while disconnected. It cannot be reconciled
  // against Google until the teacher reconnects the account.
  if (!connection) {
    return NextResponse.json({ space: linkedSpace, checked: false }, { headers: { "Cache-Control": "private, no-store" } });
  }

  try {
    const accessToken = await googleChatAccessToken(connection);
    const live = await getLiveGoogleChatSpace({
      accessToken,
      schoolId: teacher.schoolId,
      subjectId,
      teacherId: teacher.id,
      spaceName: linkedSpace.spaceName
    });
    if (live.deleted) {
      return NextResponse.json(
        { space: null, deleted: true, checked: true },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }
    return NextResponse.json({
      space: {
        ...linkedSpace,
        displayName: live.space?.displayName || linkedSpace.displayName,
        spaceUri: live.space?.spaceUri || linkedSpace.spaceUri,
        externalUserAllowed: live.space?.externalUserAllowed ?? linkedSpace.externalUserAllowed
      },
      checked: true
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not verify the linked Google Chat Space."
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid Google Chat Space name." }, { status: 400 });
  const subject = await prisma.subject.findFirst({
    where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
    select: { id: true, title: true, code: true, googleChatSpace: { select: { spaceName: true } } }
  });
  if (!subject) return NextResponse.json({ error: "Class not found." }, { status: 404 });
  const connection = await prisma.googleChatConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
  });
  if (!connection) return NextResponse.json({ error: "Connect your Google account first." }, { status: 409 });
  try {
    const token = await googleChatAccessToken(connection);

    // A previous deleted Space may still be saved if the teacher reached
    // create/relink before the background status check ran. Reconcile that
    // record here so a replacement can be created without manual DB cleanup.
    // Keep an existing link when Google confirms it is still live, and never
    // unlink it on authorization, rate-limit, or transient API failures.
    if (subject.googleChatSpace) {
      const live = await getLiveGoogleChatSpace({
        accessToken: token,
        schoolId: teacher.schoolId,
        subjectId,
        teacherId: teacher.id,
        spaceName: subject.googleChatSpace.spaceName
      });
      if (!live.deleted) {
        return NextResponse.json(
          { error: "A Google Chat Space is still linked to this class. Refresh its status before creating or linking a replacement." },
          { status: 409 }
        );
      }
    }

    const defaultName = `${subject.code} — ${subject.title}`.slice(0, 100);
    type ChatSpace = { name: string; displayName?: string; spaceUri?: string; externalUserAllowed?: boolean };
    let space: ChatSpace;
    let consumerAccountDefaultSharing = false;
    if (parsed.data.spaceName) {
      space = await googleChatRequest<ChatSpace>(token, parsed.data.spaceName);
    } else {
      const displayName = parsed.data.displayName || defaultName;
      try {
        space = await googleChatRequest<ChatSpace>(token, "spaces", {
          method: "POST",
          body: JSON.stringify({ spaceType: "SPACE", displayName, externalUserAllowed: true })
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!/credential used in the request can't be used to create a space/i.test(message)) throw error;

        // Google requires externalUserAllowed to be omitted for consumer/unmanaged
        // accounts. Those accounts default to allowing any Google Chat user.
        try {
          space = await googleChatRequest<ChatSpace>(token, "spaces", {
            method: "POST",
            body: JSON.stringify({ spaceType: "SPACE", displayName })
          });
          consumerAccountDefaultSharing = true;
        } catch {
          throw new Error(
            "This Google account could not create a Chat Space through the Google Chat API. Use a Google Workspace Business or Enterprise account with Google Chat enabled, or link an existing Space."
          );
        }
      }
    }
    if (parsed.data.spaceName) {
      const existingMemberships = await googleChatRequest<{ members?: Array<{ name?: string }> }>(
        token, `${space.name}/members?pageSize=2`
      );
      if ((existingMemberships.members || []).length > 1) {
        return NextResponse.json({ error: "Only link an empty Space (with you as its sole member). Create a new Space if this one already has other participants, so SAGA can enforce the class roster." }, { status: 409 });
      }
      const alreadyLinked = await prisma.googleChatSpace.findUnique({ where: { spaceName: space.name }, select: { id: true } });
      if (alreadyLinked) return NextResponse.json({ error: "This Google Chat Space is already linked to another SAGA class." }, { status: 409 });
    }
    const externalUserAllowed = space.externalUserAllowed === true ||
      (consumerAccountDefaultSharing && space.externalUserAllowed == null);
    if (!externalUserAllowed) {
      return NextResponse.json({ error: "Choose a Space that allows external users, so students using Gmail or another Workspace can be invited when school policies permit." }, { status: 400 });
    }
    const saved = await prisma.googleChatSpace.create({
      data: {
        schoolId: teacher.schoolId, subjectId, teacherId: teacher.id,
        spaceName: space.name, displayName: space.displayName || parsed.data.displayName || defaultName, spaceUri: space.spaceUri || null, externalUserAllowed
      },
      select: { spaceName: true, displayName: true, spaceUri: true, externalUserAllowed: true, createdAt: true }
    });
    return NextResponse.json({ space: saved }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create a Google Chat Space.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
