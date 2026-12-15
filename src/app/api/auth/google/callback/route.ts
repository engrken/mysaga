import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  clearGoogleIdentityLinkCookies,
  clearGoogleSignInCookies,
  completeGoogleIdentityLinkOAuth,
  completeGoogleSignInOAuth,
  GoogleIdentityLinkError,
  GoogleSignInError,
  isGoogleIdentityLinkOAuthState
} from "@/lib/google-auth";

export const runtime = "nodejs";

function noStoreRedirect(url: URL) {
  return NextResponse.redirect(url, { headers: { "Cache-Control": "no-store" } });
}

async function identityLinkErrorRedirect(origin: string, code: string) {
  await clearGoogleIdentityLinkCookies();
  const student = await getSession().catch(() => null);
  const allowed = new Set([
    "account-unavailable",
    "invalid-state",
    "token-exchange-failed",
    "identity-unverified",
    "session-required",
    "email-mismatch",
    "identity-conflict",
    "identity-already-linked",
    "throttled",
    "cancelled"
  ]);
  const reason = allowed.has(code) ? code : "failed";
  if (student?.role === "STUDENT" && !student.isDemo) {
    return noStoreRedirect(new URL(
      `/${encodeURIComponent(student.school.slug)}/profile?googleIdentityError=${encodeURIComponent(reason)}`,
      origin
    ));
  }
  return noStoreRedirect(new URL("/login?googleError=invalid-state", origin));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const providerError = url.searchParams.get("error");
  const identityLinkState = state ? await isGoogleIdentityLinkOAuthState(state) : false;

  if (providerError || !code || !state) {
    if (identityLinkState) {
      return identityLinkErrorRedirect(url.origin, "cancelled");
    }
    await clearGoogleSignInCookies();
    await clearGoogleIdentityLinkCookies();
    return noStoreRedirect(new URL(
      providerError ? "/login?googleError=cancelled" : "/login?googleError=invalid-state",
      url.origin
    ));
  }

  try {
    const result = identityLinkState
      ? await completeGoogleIdentityLinkOAuth(code, state)
      : await completeGoogleSignInOAuth(code, state);
    const target = new URL(result.redirectTo, url.origin);
    if (target.origin !== url.origin) {
      if (identityLinkState) return identityLinkErrorRedirect(url.origin, "invalid-state");
      return noStoreRedirect(new URL("/login?googleError=invalid-state", url.origin));
    }
    return noStoreRedirect(target);
  } catch (error) {
    if (identityLinkState) {
      const reason = error instanceof GoogleIdentityLinkError ? error.code : "failed";
      return identityLinkErrorRedirect(url.origin, reason);
    }

    await clearGoogleSignInCookies();
    await clearGoogleIdentityLinkCookies();
    const errorCode = error instanceof GoogleSignInError ? error.code : "failed";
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
    const reason = allowed.has(errorCode) ? errorCode : "failed";
    return noStoreRedirect(new URL(`/login?googleError=${encodeURIComponent(reason)}`, url.origin));
  }
}
