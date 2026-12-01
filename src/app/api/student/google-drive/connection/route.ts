import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET() {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const connection = await prisma.googleDriveStudentConnection.findUnique({
    where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
    select: { googleEmail: true, createdAt: true, updatedAt: true }
  });
  return NextResponse.json(
    { connected: Boolean(connection), connection },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function DELETE() {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  await prisma.googleDriveStudentConnection.deleteMany({
    where: { schoolId: student.schoolId, studentId: student.id }
  });
  return NextResponse.json({ ok: true });
}
