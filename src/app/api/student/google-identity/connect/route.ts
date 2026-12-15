import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { createGoogleIdentityLinkOAuthUrl, GoogleIdentityLinkError } from "@/lib/google-auth";

export const runtime = "nodejs";

function redirectError(request: Request, code: string) {
  const studentPath = "/profile?googleIdentityError=" + encodeURIComponent(code);
  return NextResponse.redirect(new URL(studentPath, new URL(request.url).origin), {
    headers: { "Cache-Control": "no-store" }
  });
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "This request must come from the SAGA Portal origin." }, { status: 403 });
  }

  const student = await requireRole("STUDENT");
  if (!student || student.isDemo || !student.emailVerifiedAt) {
    return redirectError(request, "account-unavailable");
  }

  const throttle = await checkAuthThrottle(
    request,
    "student-google-identity-link:" + student.id,
    5,
    60 * 60 * 1000,
    "identity"
  );
  if (!throttle.allowed) return redirectError(request, "throttled");

  try {
    const authorizationUrl = await createGoogleIdentityLinkOAuthUrl();
    return NextResponse.redirect(authorizationUrl, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    const code = error instanceof GoogleIdentityLinkError ? error.code : "failed";
    return redirectError(request, code);
  }
}
