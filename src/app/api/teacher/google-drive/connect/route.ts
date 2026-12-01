import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { createGoogleDriveOAuthUrl } from "@/lib/google-drive";

export const runtime = "nodejs";

export async function GET() {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) {
    return NextResponse.json({ error: "Only an authenticated teacher can connect Google Drive." }, { status: 401 });
  }
  try {
    return NextResponse.redirect(await createGoogleDriveOAuthUrl({
      id: teacher.id,
      schoolId: teacher.schoolId
    }));
  } catch {
    return NextResponse.json({ error: "Google Drive is not configured yet." }, { status: 503 });
  }
}
