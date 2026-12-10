import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { createGoogleChatStudentOAuthUrl } from "@/lib/google-chat-student";
import { createGoogleOAuthReturnTarget } from "@/lib/google-oauth-return";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo || !student.emailVerifiedAt) {
    return NextResponse.json({ error: "Only a verified student account can connect Google Chat." }, { status: 401 });
  }
  try {
    const url = new URL(request.url);
    const returnTarget = createGoogleOAuthReturnTarget(request.url, url.searchParams.get("returnTo"));
    const requestMessageManagement = url.searchParams.get("manageMessages") === "1";
    return NextResponse.redirect(await createGoogleChatStudentOAuthUrl({
      id: student.id,
      schoolId: student.schoolId
    }, returnTarget, requestMessageManagement));
  } catch {
    return NextResponse.json({ error: "Student Google Chat connection is not available right now." }, { status: 503 });
  }
}
