import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import { withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { hasApprovedGoogleChatScopes, hasOnlyGoogleChatScopes, hasRetiredGoogleChatMessageScope } from "@/lib/google-chat-scopes";

export async function GET() {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const withTeacherContext = <T>(operation: (transaction: Prisma.TransactionClient) => Promise<T>) =>
    withSchoolPrincipalContextTransaction(
      { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", sessionVersion: teacher.sessionVersion },
      operation
    );
  const connection = await withTeacherContext(transaction =>
    transaction.googleChatConnection.findUnique({
      where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } },
      select: { googleEmail: true, createdAt: true, updatedAt: true, scopes: true }
    })
  );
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
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const withTeacherContext = <T>(operation: (transaction: Prisma.TransactionClient) => Promise<T>) =>
    withSchoolPrincipalContextTransaction(
      { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", sessionVersion: teacher.sessionVersion },
      operation
    );
  await withTeacherContext(transaction =>
    transaction.googleChatConnection.deleteMany({ where: { schoolId: teacher.schoolId, teacherId: teacher.id } })
  );
  return NextResponse.json({ ok: true });
}
