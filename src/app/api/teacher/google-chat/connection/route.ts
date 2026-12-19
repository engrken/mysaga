import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasApprovedGoogleChatScopes, hasOnlyGoogleChatScopes, hasRetiredGoogleChatMessageScope } from "@/lib/google-chat-scopes";
import { isCommunicationsUatEnabledForUser } from "@/lib/communications-uat";

export async function GET() {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isCommunicationsUatEnabledForUser(teacher)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const connection = await prisma.googleChatConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } },
    select: { googleEmail: true, createdAt: true, updatedAt: true, scopes: true }
  });
  const scopesGranted = Boolean(connection && hasApprovedGoogleChatScopes(connection.scopes));
  const scopeCleanupRequired = Boolean(connection && !hasOnlyGoogleChatScopes(connection.scopes));
  const retiredMessageScopePresent = Boolean(connection && hasRetiredGoogleChatMessageScope(connection.scopes));
  return NextResponse.json({
    connected: Boolean(connection),
    scopesGranted,
    reconnectRequired: Boolean(connection && !scopesGranted),
    scopeCleanupRequired,
    retiredMessageScopePresent,
    connection: connection ? {
      googleEmail: connection.googleEmail,
      createdAt: connection.createdAt,
      updatedAt: connection.updatedAt
    } : null
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE() {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isCommunicationsUatEnabledForUser(teacher)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  await prisma.googleChatConnection.deleteMany({ where: { schoolId: teacher.schoolId, teacherId: teacher.id } });
  return NextResponse.json({ ok: true });
}
