import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { getLiveGoogleChatSpace, googleChatAccessToken, googleChatRequest } from "@/lib/google-chat";
import { GOOGLE_CHAT_SCOPE, hasGoogleChatScopes, hasApprovedGoogleChatScopes } from "@/lib/google-chat-scopes";
import { syncGoogleChatSubjectRoster } from "@/lib/google-chat-provisioning";

export const runtime = "nodejs";
type Context = { params: Promise<{ subjectId: string }> };
const schema = z.object({ displayName: z.string().trim().min(1).max(100).optional(), spaceName: z.string().regex(/^spaces\/[A-Za-z0-9_-]+$/).optional(), replaceInaccessibleSpace: z.boolean().optional() });

export async function GET(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const };
  const subject = await withSchoolPrincipalContextTransaction(principal, tx => tx.subject.findFirst({
    where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
    select: { googleChatSpace: { select: { spaceName: true, displayName: true, spaceUri: true, externalUserAllowed: true, createdAt: true } } }
  })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return null;
    throw cause;
  });
  if (!subject) return NextResponse.json({ error: "Class not found." }, { status: 404 });
  const linkedSpace = subject.googleChatSpace;
  if (!linkedSpace) {
    return NextResponse.json({ space: null, checked: true }, { headers: { "Cache-Control": "private, no-store" } });
  }

  const connection = await withSchoolPrincipalContextTransaction(principal, tx =>
    tx.googleChatConnection.findUnique({
      where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
    })
  ).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return null;
    throw cause;
  });
  // Keep the saved link visible while disconnected. It cannot be reconciled
  // against Google until the teacher reconnects the account.
  if (!connection) {
    return NextResponse.json({ space: linkedSpace, checked: false }, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (!hasApprovedGoogleChatScopes(connection.scopes) || !hasGoogleChatScopes(connection.scopes, [GOOGLE_CHAT_SCOPE.spacesReadonly])) {
    return NextResponse.json({ error: "Reconnect Google Chat and approve chat.spaces.readonly to verify the linked Space.", reconnectRequired: true }, { status: 409, headers: { "Cache-Control": "private, no-store" } });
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
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    if (status === 403) {
      // Google may deny access when this user is no longer a member of the
      // saved Space. A 403 is not proof that the Space was deleted, so keep
      // the class link and expose an explicit, teacher-confirmed replacement.
      return NextResponse.json({
        space: linkedSpace,
        inaccessible: true,
        checked: true,
        error: "Google Chat no longer allows this account to access the linked Space. It may still exist, or this account may no longer be a member. You can explicitly replace the SAGA link without deleting the old Google Chat Space."
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not verify the linked Google Chat Space."
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid Google Chat Space name." }, { status: 400 });
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const };
  const preflight = await withSchoolPrincipalContextTransaction(principal, async tx => {
    const subject = await tx.subject.findFirst({
      where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
      select: { id: true, title: true, code: true, googleChatSpace: { select: { spaceName: true } } }
    });
    if (!subject) return { kind: "class-not-found" as const };
    const connection = await tx.googleChatConnection.findUnique({
      where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
    });
    return { kind: "ready" as const, subject, connection };
  }).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (preflight.kind === "unauthorized") return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (preflight.kind === "class-not-found") return NextResponse.json({ error: "Class not found." }, { status: 404 });
  const { subject, connection } = preflight;
  if (!connection) return NextResponse.json({ error: "Connect your Google account first." }, { status: 409 });
  const requiredActionScopes = subject.googleChatSpace && parsed.data.spaceName
    ? [GOOGLE_CHAT_SCOPE.spacesReadonly, GOOGLE_CHAT_SCOPE.memberships]
    : [GOOGLE_CHAT_SCOPE.spacesReadonly, GOOGLE_CHAT_SCOPE.memberships, ...(parsed.data.spaceName ? [] : [GOOGLE_CHAT_SCOPE.spacesCreate])];
  if (!hasApprovedGoogleChatScopes(connection.scopes) || !hasGoogleChatScopes(connection.scopes, requiredActionScopes)) {
    return NextResponse.json({ error: "Reconnect Google Chat and approve the Space and membership permissions required for this action.", reconnectRequired: true }, { status: 409 });
  }
  let actionStage = subject.googleChatSpace ? "verify-existing-space" : "create-space";
  try {
    const token = await googleChatAccessToken(connection);

    // A previous deleted Space may still be saved if the teacher reached
    // create/relink before the background status check ran. Reconcile that
    // record here so a replacement can be created without manual DB cleanup.
    // Keep an existing link when Google confirms it is still live, and never
    // unlink it on authorization, rate-limit, or transient API failures.
    if (subject.googleChatSpace) {
      try {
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
      } catch (error) {
        const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
        if (status !== 403) throw error;

        // A 403 can mean the connected user is no longer a member of the
        // Space; it does not establish that the remote Space was deleted.
        // Require an explicit teacher confirmation before removing only the
        // SAGA association and resetting membership tracking for a new Space.
        if (!parsed.data.replaceInaccessibleSpace) {
          return NextResponse.json({
            error: "Google Chat denied access to the Space currently linked to this class. It may still exist, but this Google account cannot manage it. Confirm replacement to remove only SAGA's link and create a new Space; the old Google Chat Space and its participants will not be deleted.",
            replacementConfirmationRequired: true
          }, { status: 409 });
        }

        await withSchoolPrincipalContextTransaction(principal, async tx => {
          const removed = await tx.googleChatSpace.deleteMany({
            where: {
              schoolId: teacher.schoolId,
              subjectId,
              teacherId: teacher.id,
              spaceName: subject.googleChatSpace!.spaceName
            }
          });
          if (removed.count > 0) {
            await tx.googleChatMembershipSync.updateMany({
              where: { schoolId: teacher.schoolId, subjectId, subject: { schoolId: teacher.schoolId, teacherId: teacher.id } },
              data: { googleMembershipName: null, status: "PENDING", lastError: null }
            });
          }
        });
        const remainingLink = await withSchoolPrincipalContextTransaction(principal, tx =>
          tx.googleChatSpace.findFirst({
            where: { subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
            select: { spaceName: true }
          })
        );
        if (remainingLink) {
          return NextResponse.json(
            { error: "The class Space link changed while you were replacing it. Refresh the page and try again." },
            { status: 409 }
          );
        }
      }
    }

    const defaultName = `${subject.code} — ${subject.title}`.slice(0, 100);
    type ChatSpace = { name: string; displayName?: string; spaceUri?: string; externalUserAllowed?: boolean };
    let space: ChatSpace;
    let consumerAccountDefaultSharing = false;
    if (parsed.data.spaceName) {
      actionStage = "load-selected-space";
      space = await googleChatRequest<ChatSpace>(token, parsed.data.spaceName);
    } else {
      actionStage = "create-space";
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
      actionStage = "check-selected-space-members";
      const existingMemberships = await googleChatRequest<{ members?: Array<{ name?: string }> }>(
        token, `${space.name}/members?pageSize=2`
      );
      if ((existingMemberships.members || []).length > 1) {
        return NextResponse.json({ error: "Only link an empty Space (with you as its sole member). Create a new Space if this one already has other participants, so SAGA can enforce the class roster." }, { status: 409 });
      }
      const alreadyLinked = await withSchoolPrincipalContextTransaction(principal, tx =>
        tx.googleChatSpace.findFirst({
          where: { schoolId: teacher.schoolId, spaceName: space.name },
          select: { id: true }
        })
      );
      if (alreadyLinked) return NextResponse.json({ error: "This Google Chat Space is already linked to another SAGA class." }, { status: 409 });
    }
    const externalUserAllowed = space.externalUserAllowed === true ||
      (consumerAccountDefaultSharing && space.externalUserAllowed == null);
    if (!externalUserAllowed) {
      return NextResponse.json({ error: "Choose a Space that allows external users, so students using Gmail or another Workspace can be invited when school policies permit." }, { status: 400 });
    }
    actionStage = "save-saga-link";
    const saveResult = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const currentSubject = await tx.subject.findFirst({
        where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
        select: { id: true, googleChatSpace: { select: { spaceName: true } } }
      });
      if (!currentSubject) return { kind: "class-not-found" as const };
      if (currentSubject.googleChatSpace) return { kind: "already-linked" as const };
      const existingSpace = await tx.googleChatSpace.findFirst({
        where: { schoolId: teacher.schoolId, spaceName: space.name },
        select: { id: true }
      });
      if (existingSpace) return { kind: "already-linked" as const };
      const saved = await tx.googleChatSpace.create({
        data: {
          schoolId: teacher.schoolId, subjectId, teacherId: teacher.id,
          spaceName: space.name, displayName: space.displayName || parsed.data.displayName || defaultName, spaceUri: space.spaceUri || null, externalUserAllowed
        },
        select: { spaceName: true, displayName: true, spaceUri: true, externalUserAllowed: true, createdAt: true }
      });
      return { kind: "saved" as const, saved };
    }).catch(cause => {
      if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
      if (cause && typeof cause === "object" && "code" in cause && cause.code === "P2002") return { kind: "already-linked" as const };
      throw cause;
    });
    if (saveResult.kind === "unauthorized") return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    if (saveResult.kind === "class-not-found") return NextResponse.json({ error: "Class not found." }, { status: 404 });
    if (saveResult.kind === "already-linked") return NextResponse.json({ error: "This Google Chat Space is already linked to a SAGA class." }, { status: 409 });
    const saved = saveResult.saved;
    let rosterSync = null;
    try {
      rosterSync = await syncGoogleChatSubjectRoster(subjectId, teacher.schoolId, teacher.id);
    } catch {
      // Space setup succeeds even if invitations must be retried from the controls.
    }
    return NextResponse.json({ space: saved, rosterSync }, { status: 201 });
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    if (status === 403 && actionStage === "create-space") {
      return NextResponse.json({
        error: "Google Chat denied the request to create a new Space. SAGA has already checked the old class link. Verify that the Google Chat API is enabled and configured in the Google Cloud project, and that this account is allowed to create Spaces.",
        diagnosticCode: "GOOGLE_CHAT_CREATE_FORBIDDEN",
        actionStage
      }, { status: 502 });
    }
    const message = error instanceof Error ? error.message : "Could not create a Google Chat Space.";
    return NextResponse.json({ error: message, actionStage }, { status: 502 });
  }
}
