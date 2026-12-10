import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { createGoogleOAuthUrl } from "@/lib/google-chat";
import { createGoogleOAuthReturnTarget } from "@/lib/google-oauth-return";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const url = new URL(request.url);
    const returnTarget = createGoogleOAuthReturnTarget(request.url, url.searchParams.get("returnTo"));
    const requestMessageManagement = url.searchParams.get("manageMessages") === "1";
    return NextResponse.redirect(await createGoogleOAuthUrl(
      { id: teacher.id, schoolId: teacher.schoolId },
      returnTarget,
      requestMessageManagement
    ));
  } catch {
    return NextResponse.json({ error: "Google Chat is not configured yet." }, { status: 503 });
  }
}
