import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

export const runtime = "nodejs";

export async function GET() {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (student.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const loaded = await withSchoolPrincipalContextTransaction({
    id: student.id,
    schoolId: student.schoolId,
    role: "STUDENT",
    isDemo: student.isDemo
  }, tx => tx.googleDriveStudentConnection.findUnique({
    where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
    select: { googleEmail: true, createdAt: true, updatedAt: true }
  })).then(connection => ({ kind: "data" as const, connection })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (loaded.kind === "unauthorized") return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const connection = loaded.connection;
  return NextResponse.json(
    { connected: Boolean(connection), connection },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function DELETE() {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (student.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const deleted = await withSchoolPrincipalContextTransaction({
    id: student.id,
    schoolId: student.schoolId,
    role: "STUDENT",
    isDemo: student.isDemo
  }, tx => tx.googleDriveStudentConnection.deleteMany({
    where: { schoolId: student.schoolId, studentId: student.id }
  })).then(() => ({ kind: "deleted" as const })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (deleted.kind === "unauthorized") return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  return NextResponse.json({ ok: true });
}
