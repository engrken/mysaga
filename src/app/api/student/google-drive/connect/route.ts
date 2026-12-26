import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { createGoogleDriveStudentOAuthUrl } from "@/lib/google-drive-student";
import { createGoogleOAuthReturnTarget } from "@/lib/google-oauth-return";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo || !student.emailVerifiedAt) {
    return NextResponse.json({ error: "Only a verified student account can connect Google Drive." }, { status: 401 });
  }
  try {
    const url = new URL(request.url);
    const returnTarget = createGoogleOAuthReturnTarget(request.url, url.searchParams.get("returnTo"));
    return NextResponse.redirect(await createGoogleDriveStudentOAuthUrl({
      id: student.id,
      schoolId: student.schoolId,
      sessionVersion: student.sessionVersion
    }, returnTarget));
  } catch {
    return NextResponse.json({ error: "Google Drive is not configured yet." }, { status: 503 });
  }
}
