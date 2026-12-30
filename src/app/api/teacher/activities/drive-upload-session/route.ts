import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityHeaders } from "@/lib/class-activities";
import { googleDriveAccessToken } from "@/lib/google-drive";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolSessionReadContextTransaction } from "@/lib/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_DRIVE_UPLOAD = 5_120_000_000_000;
const MAX_DRIVE_UPLOAD_SESSION_REQUEST_BYTES = 4 * 1024;
const inputSchema = z.object({
  subjectId: z.string().trim().min(1).max(128),
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(255).regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i),
  fileSize: z.number().int().min(3 * 1024 * 1024 + 1).max(MAX_DRIVE_UPLOAD)
});
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) return error("Cross-origin uploads are not allowed.", 403);
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot upload class materials.", 423);
  if (!assertActivitiesWritable("teacher")) return error("Class Activities is in read-only mode.", 423);
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_DRIVE_UPLOAD_SESSION_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The Drive upload request is too large." : "Google Drive uploads must be larger than 3 MB and no larger than 5 TB per file.", tooLarge ? 413 : 400);
  }
  const parsed = inputSchema.safeParse(rawBody);
  if (!parsed.success) return error("Google Drive uploads must be larger than 3 MB and no larger than 5 TB per file.");

  try {
    const scope = await withSchoolSessionReadContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: parsed.data.subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, gradeStatus: true }
      });
      if (!subject) return { kind: "missing" as const };
      if (subject.gradeStatus !== "DRAFT") return { kind: "locked" as const };
      const connection = await tx.googleDriveConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
      });
      return connection ? { kind: "ready" as const, subject, connection } : { kind: "no-drive" as const };
    });
    if (scope.kind === "missing") return error("Class not found.", 404);
    if (scope.kind === "locked") return error("Recall the class record to Draft before uploading class materials.", 409);
    if (scope.kind === "no-drive") return error("Connect Google Drive before uploading files larger than 3 MB.", 409);
    const { subject, connection } = scope;
    const token = await googleDriveAccessToken(connection);
    const fileName = parsed.data.fileName.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
    const metadata = {
      name: fileName,
      mimeType: parsed.data.fileType,
      description: "Uploaded through SAGA Portal Class Activities.",
      appProperties: {
        sagaSchoolId: teacher.schoolId,
        sagaClassId: subject.id,
        sagaTeacherId: teacher.id,
        sagaPurpose: "class-activity-material"
      }
    };
    const origin = request.headers.get("origin") || new URL(request.url).origin;
    const response = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink,appProperties",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": parsed.data.fileType,
          "X-Upload-Content-Length": String(parsed.data.fileSize),
          Origin: origin
        },
        body: JSON.stringify(metadata),
        cache: "no-store"
      }
    );
    if (!response.ok) {
      const details = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      throw new Error(details?.error?.message || "Google Drive could not start the upload.");
    }
    const location = response.headers.get("Location");
    if (!location) throw new Error("Google Drive did not return a resumable upload session.");
    const sessionUrl = new URL(location);
    if (sessionUrl.origin !== "https://www.googleapis.com" || !sessionUrl.pathname.startsWith("/upload/drive/v3/files")) {
      throw new Error("Google Drive returned an invalid upload session.");
    }
    return reply({ uploadUrl: sessionUrl.toString(), fileName, fileSize: parsed.data.fileSize, mimeType: parsed.data.fileType }, 201);
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Your school session changed. Sign in again.", 401);
    console.error("Class activity Google Drive upload session failed:", cause);
    return error("Google Drive could not prepare the upload. Reconnect Drive or try again.", 502);
  }
}
