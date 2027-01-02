import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

export const runtime = "nodejs";

export async function GET() {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ connected: false, connection: null }, { headers: { "Cache-Control": "private, no-store" } });
  const loaded = await withSchoolPrincipalContextTransaction({
    id: teacher.id,
    schoolId: teacher.schoolId,
    role: "TEACHER",
    isDemo: teacher.isDemo
  }, tx => tx.googleDriveConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } },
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
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ ok: true });
  const deleted = await withSchoolPrincipalContextTransaction({
    id: teacher.id,
    schoolId: teacher.schoolId,
    role: "TEACHER",
    isDemo: teacher.isDemo
  }, tx => tx.googleDriveConnection.deleteMany({
    where: { schoolId: teacher.schoolId, teacherId: teacher.id }
  })).then(() => ({ kind: "deleted" as const })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (deleted.kind === "unauthorized") return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  return NextResponse.json({ ok: true });
}
