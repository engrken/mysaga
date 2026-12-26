import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

export const runtime = "nodejs";

export async function GET() {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (student.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const connection = await withSchoolPrincipalContextTransaction({
    id: student.id,
    schoolId: student.schoolId,
    role: "STUDENT",
    isDemo: student.isDemo
  }, tx => tx.googleDriveStudentConnection.findUnique({
    where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
    select: { googleEmail: true, createdAt: true, updatedAt: true }
  })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return null;
    throw cause;
  });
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
  })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return null;
    throw cause;
  });
  if (!deleted) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  return NextResponse.json({ ok: true });
}
