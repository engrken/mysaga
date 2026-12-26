import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { createGoogleDriveOAuthUrl } from "@/lib/google-drive";
import { createGoogleOAuthReturnTarget } from "@/lib/google-oauth-return";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) {
    return NextResponse.json({ error: "Only an authenticated teacher can connect Google Drive." }, { status: 401 });
  }
  try {
    const url = new URL(request.url);
    const returnTarget = createGoogleOAuthReturnTarget(request.url, url.searchParams.get("returnTo"));
    return NextResponse.redirect(await createGoogleDriveOAuthUrl({
      id: teacher.id,
      schoolId: teacher.schoolId,
      sessionVersion: teacher.sessionVersion
    }, returnTarget));
  } catch {
    return NextResponse.json({ error: "Google Drive is not configured yet." }, { status: 503 });
  }
}
