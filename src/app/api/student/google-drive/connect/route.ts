import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { createGoogleDriveStudentOAuthUrl } from "@/lib/google-drive-student";

export const runtime = "nodejs";

export async function GET() {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo || !student.emailVerifiedAt) {
    return NextResponse.json({ error: "Only a verified student account can connect Google Drive." }, { status: 401 });
  }
  try {
    return NextResponse.redirect(await createGoogleDriveStudentOAuthUrl({
      id: student.id,
      schoolId: student.schoolId
    }));
  } catch {
    return NextResponse.json({ error: "Google Drive is not configured yet." }, { status: 503 });
  }
}
