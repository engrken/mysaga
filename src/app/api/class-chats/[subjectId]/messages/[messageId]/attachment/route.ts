import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { findClassChatAccess, findClassChatSubjectInTransaction } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { isAllowedClassChatMimeType } from "@/lib/class-chat-files";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { withPortalFileDeliveryTelemetry } from "@/lib/portal-performance";

export const runtime = "nodejs";
const json = (message: string, status: number) => NextResponse.json(
  { error: message }, { status, headers: { "Cache-Control": "private, no-store" } }
);

export async function GET(request: Request, context: { params: Promise<{ subjectId: string; messageId: string }> }) {
  return withPortalFileDeliveryTelemetry("class-chat-attachment-download", async telemetry => {
  const { subjectId, messageId } = await context.params;
  const access = await telemetry.measureStage("session", () => findClassChatAccess(subjectId));
  if (!access) return json("File not found.", 404);
  if (access.user.role === "TEACHER" || access.user.role === "STUDENT") telemetry.setRole(access.user.role);
  const throttle = await telemetry.measureStage("lookup", () =>
    checkAuthThrottle(request, `class-chat-download:${access.user.id}`, 60, 60_000, "identity")
  );
  if (!throttle.allowed) return json("Too many file requests. Please try again shortly.", 429);

  const inlineRequested = new URL(request.url).searchParams.get("inline") === "1";
  const message = await telemetry.measureStage("lookup", () =>
    withSchoolPrincipalContextTransaction({
      id: access.user.id,
      schoolId: access.user.schoolId,
      role: access.user.role,
      isDemo: access.user.isDemo
    }, async tx => {
      const subject = await findClassChatSubjectInTransaction(tx, access.user, subjectId);
      if (!subject) return null;
      const loaded = await tx.classChatMessage.findFirst({
        where: { id: messageId, subjectId: subject.id, fileKey: { not: null }, fileName: { not: null } },
        select: { fileKey: true, fileName: true, mimeType: true }
      });
      if (!loaded?.fileKey || !loaded.fileName ||
          !loaded.fileKey.startsWith(`class-chat-messages/${subjectId}/`) ||
          loaded.fileKey.includes("..") || loaded.fileKey.includes("\\")) {
        return null;
      }
      return {
        fileKey: loaded.fileKey!,
        fileName: loaded.fileName!,
        mimeType: loaded.mimeType
      };
    }).catch(cause => {
      if (cause instanceof SchoolPrincipalContextError) return null;
      throw cause;
    })
  );
  if (!message) return json("File not found.", 404);
  try {
    const safeName = sanitizeR2FileName(message.fileName);
    const inlineSafe = inlineRequested && isAllowedClassChatMimeType(message.mimeType) && /^(image|audio|video)\//.test(message.mimeType || "");
    const command = new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: message.fileKey,
      ResponseContentType: isAllowedClassChatMimeType(message.mimeType) ? message.mimeType : "application/octet-stream",
      ResponseContentDisposition: (inlineSafe ? "inline" : 'attachment; filename="' + safeName + '"'),
      ResponseCacheControl: "private, no-store"
    });
    const signedUrl = await telemetry.measureStage("provider", () => getSignedUrl(getR2Client(), command, { expiresIn: 180 }));
    return NextResponse.redirect(signedUrl, {
      status: 302,
      headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }
    });
  } catch {
    return json("The file is temporarily unavailable. Please try again.", 503);
  }
  });
}
