import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { GOOGLE_CHAT_STUDENT_SCOPES, hasGoogleChatScopes } from "@/lib/google-chat-scopes";

export const runtime = "nodejs";

export async function GET() {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const connection = await prisma.googleChatStudentConnection.findUnique({
    where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
    select: { googleEmail: true, scopes: true, createdAt: true, updatedAt: true }
  });
  const connected = Boolean(
    connection &&
    hasGoogleChatScopes(connection.scopes, GOOGLE_CHAT_STUDENT_SCOPES) &&
    connection.googleEmail.trim().toLowerCase() === student.email.trim().toLowerCase()
  );
  return NextResponse.json({
    connected,
    reconnectRequired: Boolean(connection && !connected),
    connection: connection ? {
      googleEmail: connection.googleEmail,
      createdAt: connection.createdAt,
      updatedAt: connection.updatedAt
    } : null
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
