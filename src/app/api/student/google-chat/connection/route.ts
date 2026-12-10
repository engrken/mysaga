import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { CHAT_MESSAGES_CREATE_SCOPE, CHAT_MESSAGES_MANAGE_SCOPE } from "@/lib/google-chat";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET() {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const connection = await prisma.googleChatStudentConnection.findUnique({
    where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
    select: { googleEmail: true, scopes: true, createdAt: true, updatedAt: true }
  });
  const scopes = new Set((connection?.scopes ?? "").split(/\s+/).filter(Boolean));
  return NextResponse.json({
    connected: Boolean(connection && (scopes.has(CHAT_MESSAGES_CREATE_SCOPE) || scopes.has(CHAT_MESSAGES_MANAGE_SCOPE)) &&
      connection.googleEmail.toLowerCase() === student.email.toLowerCase()),
    messageManagementScopeGranted: scopes.has(CHAT_MESSAGES_MANAGE_SCOPE),
    connection: connection ? { googleEmail: connection.googleEmail, createdAt: connection.createdAt, updatedAt: connection.updatedAt } : null
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE() {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  await prisma.googleChatStudentConnection.deleteMany({
    where: { schoolId: student.schoolId, studentId: student.id }
  });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
}
