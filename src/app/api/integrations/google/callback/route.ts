import { decodeJwt } from "jose";
import { NextResponse } from "next/server";
import { completeGoogleOAuth, getGoogleOAuthReturnTarget } from "@/lib/google-chat";
import { completeGoogleDriveOAuth, getGoogleDriveOAuthReturnTarget } from "@/lib/google-drive";
import { retryGoogleDrivePermissionRevocationsForOwner } from "@/lib/google-drive-permission-lifecycle";
import {
  completeGoogleDriveStudentOAuth,
  getGoogleDriveStudentOAuthReturnTarget
} from "@/lib/google-drive-student";
import {
  completeGoogleChatStudentOAuth,
  getGoogleChatStudentOAuthReturnTarget
} from "@/lib/google-chat-student";

export const runtime = "nodejs";

function drivePopupResult(status: "connected" | "error", targetOrigin: string, returnTo = "/") {
  const message = status === "connected"
    ? "Google Drive connected. You can close this window."
    : "Google Drive could not be connected. Return to SAGA and try again.";
  const fallbackUrl = new URL(returnTo, targetOrigin);
  fallbackUrl.searchParams.set("googleDrive", status);
  const fallback = fallbackUrl.toString();
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Google Drive connection</title></head>
<body style="font-family:system-ui,sans-serif;padding:2rem;text-align:center">
<p>${message}</p>
<script>
(() => {
  const result = { type: "SAGA_GOOGLE_DRIVE_OAUTH", status: ${JSON.stringify(status)} };
  if (window.opener) {
    window.opener.postMessage(result, ${JSON.stringify(targetOrigin)});
    window.close();
  } else {
    window.location.replace(${JSON.stringify(fallback)});
  }
})();
</script>
</body></html>`;
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    }
  });
}

function studentDrivePopupResult(status: "connected" | "error", targetOrigin: string, returnTo = "/") {
  const message = status === "connected"
    ? "Google Drive connected. You can close this window."
    : "Google Drive could not be connected. Return to SAGA and try again.";
  const fallbackUrl = new URL(returnTo, targetOrigin);
  fallbackUrl.searchParams.set("studentGoogleDrive", status);
  const fallback = fallbackUrl.toString();
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Student Google Drive connection</title></head>
<body style="font-family:system-ui,sans-serif;padding:2rem;text-align:center">
<p>${message}</p>
<script>
(() => {
  const result = { type: "SAGA_STUDENT_GOOGLE_DRIVE_OAUTH", status: ${JSON.stringify(status)} };
  if (window.opener) {
    window.opener.postMessage(result, ${JSON.stringify(targetOrigin)});
    window.close();
  } else {
    window.location.replace(${JSON.stringify(fallback)});
  }
})();
</script>
</body></html>`;
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    }
  });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const providerError = url.searchParams.get("error");

  let purpose = "";
  if (state) {
    try {
      purpose = String(decodeJwt(state).purpose ?? "");
    } catch {
      purpose = "";
    }
  }

  const callbackOrigin = new URL(process.env.GOOGLE_REDIRECT_URI || url.origin).origin;

  if (purpose === "google-chat-student-oauth") {
    let returnTarget = { returnOrigin: callbackOrigin, returnTo: "/" };
    if (state) {
      try { returnTarget = await getGoogleChatStudentOAuthReturnTarget(state); }
      catch { /* Invalid state is never allowed to choose a redirect destination. */ }
    }
    const destination = () => new URL(returnTarget.returnTo, returnTarget.returnOrigin);
    if (providerError || !code || !state) {
      const target = destination();
      target.searchParams.set("studentGoogleChat", "error");
      target.searchParams.set("reason", "authorization");
      return NextResponse.redirect(target);
    }
    try {
      const result = await completeGoogleChatStudentOAuth(code, state);
      const target = new URL(result.returnTo, result.returnOrigin);
      target.searchParams.set("studentGoogleChat", "connected");
      return NextResponse.redirect(target);
    } catch {
      const target = destination();
      target.searchParams.set("studentGoogleChat", "error");
      target.searchParams.set("reason", "connection");
      return NextResponse.redirect(target);
    }
  }

  if (purpose === "google-drive-student-oauth") {
    let returnTarget = { returnOrigin: callbackOrigin, returnTo: "/" };
    if (state) {
      try { returnTarget = await getGoogleDriveStudentOAuthReturnTarget(state); }
      catch { /* Invalid state is never allowed to choose a postMessage target. */ }
    }
    if (providerError || !code || !state) {
      return studentDrivePopupResult("error", returnTarget.returnOrigin, returnTarget.returnTo);
    }
    try {
      const result = await completeGoogleDriveStudentOAuth(code, state);
      try {
        await retryGoogleDrivePermissionRevocationsForOwner({ schoolId: result.student.schoolId, ownerUserId: result.student.id, purpose: "STUDENT_SUBMISSION" });
      } catch (cause) {
        console.error("Student Drive permission revocation retry deferred:", cause);
      }
      return studentDrivePopupResult("connected", result.returnOrigin, result.returnTo);
    } catch {
      return studentDrivePopupResult("error", returnTarget.returnOrigin, returnTarget.returnTo);
    }
  }

  if (purpose === "google-drive-oauth") {
    let returnTarget = { returnOrigin: callbackOrigin, returnTo: "/" };
    if (state) {
      try { returnTarget = await getGoogleDriveOAuthReturnTarget(state); }
      catch { /* Invalid state is never allowed to choose a postMessage target. */ }
    }
    if (providerError || !code || !state) {
      return drivePopupResult("error", returnTarget.returnOrigin, returnTarget.returnTo);
    }
    try {
      const result = await completeGoogleDriveOAuth(code, state);
      try {
        await retryGoogleDrivePermissionRevocationsForOwner({ schoolId: result.user.schoolId, ownerUserId: result.user.id, purpose: "CLASS_MATERIAL" });
      } catch (cause) {
        console.error("Teacher Drive permission revocation retry deferred:", cause);
      }
      return drivePopupResult("connected", result.returnOrigin, result.returnTo);
    } catch {
      return drivePopupResult("error", returnTarget.returnOrigin, returnTarget.returnTo);
    }
  }

  let chatReturnTarget = { returnOrigin: callbackOrigin, returnTo: "/" };
  if (state) {
    try { chatReturnTarget = await getGoogleOAuthReturnTarget(state); }
    catch { /* Invalid state falls back to the configured callback host. */ }
  }
  const chatDestination = () => new URL(chatReturnTarget.returnTo, chatReturnTarget.returnOrigin);

  if (providerError || !code || !state) {
    const destination = chatDestination();
    destination.searchParams.set("googleChat", "error");
    destination.searchParams.set("reason", "authorization");
    return NextResponse.redirect(destination);
  }
  try {
    const result = await completeGoogleOAuth(code, state);
    const destination = new URL(result.returnTo, result.returnOrigin);
    destination.searchParams.set("googleChat", "connected");
    return NextResponse.redirect(destination);
  } catch {
    const destination = chatDestination();
    destination.searchParams.set("googleChat", "error");
    destination.searchParams.set("reason", "connection");
    return NextResponse.redirect(destination);
  }
}
