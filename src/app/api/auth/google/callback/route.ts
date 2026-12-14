import { NextResponse } from "next/server";
import {
  clearGoogleSignInCookies,
  completeGoogleSignInOAuth,
  GoogleSignInError
} from "@/lib/google-auth";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const providerError = url.searchParams.get("error");

  if (providerError || !code || !state) {
    await clearGoogleSignInCookies();
    return NextResponse.redirect(new URL(
      providerError ? "/login?googleError=cancelled" : "/login?googleError=invalid-state",
      url.origin
    ), { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const result = await completeGoogleSignInOAuth(code, state);
    const target = new URL(result.redirectTo, url.origin);
    if (target.origin !== url.origin) {
      return NextResponse.redirect(new URL("/login?googleError=invalid-state", url.origin), {
        headers: { "Cache-Control": "no-store" }
      });
    }
    return NextResponse.redirect(target, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await clearGoogleSignInCookies();
    const code = error instanceof GoogleSignInError ? error.code : "failed";
    const allowed = new Set([
      "not-configured",
      "invalid-state",
      "identity-unverified",
      "token-exchange-failed",
      "account-not-found",
      "email-not-verified",
      "account-disabled",
      "school-inactive",
      "identity-conflict",
      "identity-already-linked",
      "class-invitation-invalid",
      "student-directory-required",
      "student-directory-mismatch",
      "student-removed",
      "student-account-conflict",
      "class-enrollment-failed",
      "terms-acknowledgement-required"
    ]);
    const reason = allowed.has(code) ? code : "failed";
    return NextResponse.redirect(new URL(`/login?googleError=${encodeURIComponent(reason)}`, url.origin), {
      headers: { "Cache-Control": "no-store" }
    });
  }
}
