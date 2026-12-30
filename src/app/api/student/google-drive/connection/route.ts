import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

export const runtime = "nodejs";

const privateHeaders = { "Cache-Control": "private, no-store" };

function principalFor(student: {
  id: string;
  schoolId: string;
  isDemo: boolean;
}) {
  return {
    id: student.id,
    schoolId: student.schoolId,
    role: "STUDENT" as const,
    isDemo: student.isDemo
  };
}

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized." }, {
    status: 401,
    headers: privateHeaders
  });
}

export async function GET() {
  const student = await requireRole("STUDENT");
  if (!student) return unauthorized();

  // Demo accounts cannot link Google Drive. Keep their status response empty
  // without attempting a protected identity/connection read.
  if (student.isDemo) {
    return NextResponse.json({ connected: false, connection: null }, {
      headers: privateHeaders
    });
  }

  try {
    const connection = await withSchoolPrincipalContextTransaction(
      principalFor(student),
      tx => tx.googleDriveStudentConnection.findUnique({
        where: {
          schoolId_studentId: {
            schoolId: student.schoolId,
            studentId: student.id
          }
        },
        select: { googleEmail: true, createdAt: true, updatedAt: true }
      })
    );

    return NextResponse.json(
      { connected: Boolean(connection), connection },
      { headers: privateHeaders }
    );
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return unauthorized();
    throw error;
  }
}

export async function DELETE() {
  const student = await requireRole("STUDENT");
  if (!student) return unauthorized();

  // There can be no provider connection for a demo account; preserve the
  // idempotent disconnect response without mutating any external permission.
  if (student.isDemo) {
    return NextResponse.json({ ok: true }, { headers: privateHeaders });
  }

  try {
    await withSchoolPrincipalContextTransaction(
      principalFor(student),
      tx => tx.googleDriveStudentConnection.deleteMany({
        where: {
          schoolId: student.schoolId,
          studentId: student.id
        }
      })
    );

    // This removes only CLEAR's stored connection/token row. It does not
    // revoke Google grants or change owner-managed Drive permissions.
    return NextResponse.json({ ok: true }, { headers: privateHeaders });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return unauthorized();
    throw error;
  }
}
