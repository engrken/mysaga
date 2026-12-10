import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { CHAT_MESSAGES_MANAGE_SCOPE, CHAT_MESSAGES_READ_SCOPE } from "@/lib/google-chat";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const connection = await prisma.googleChatConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } },
    select: { googleEmail: true, createdAt: true, updatedAt: true, scopes: true }
  });
  const scopes = new Set((connection?.scopes ?? "").split(/\s+/).filter(Boolean));
  return NextResponse.json({
    connected: Boolean(connection),
    connection: connection ? { googleEmail: connection.googleEmail, createdAt: connection.createdAt, updatedAt: connection.updatedAt } : null,
    messageScopeGranted: scopes.has(CHAT_MESSAGES_READ_SCOPE) || scopes.has(CHAT_MESSAGES_MANAGE_SCOPE),
    messageManagementScopeGranted: scopes.has(CHAT_MESSAGES_MANAGE_SCOPE)
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE() {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await prisma.googleChatConnection.deleteMany({ where: { schoolId: teacher.schoolId, teacherId: teacher.id } });
  return NextResponse.json({ ok: true });
}
