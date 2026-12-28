import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { InvalidRequestBodyError, RequestBodyTooLargeError, readJsonBodyLimited } from "@/lib/request-body";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityHeaders } from "@/lib/class-activities";
import { googleDriveAccessToken, type DriveTokenConnection } from "@/lib/google-drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_DRIVE_UPLOAD = 5_120_000_000_000;
const MAX_REQUEST_BODY_BYTES = 16 * 1024;
const inputSchema = z.object({
  subjectId: z.string().trim().min(1).max(128),
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(255).regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i),
  fileSize: z.number().int().min(3 * 1024 * 1024 + 1).max(MAX_DRIVE_UPLOAD)
});
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot upload class materials.", 423);
  if (!assertActivitiesWritable("teacher")) return error("Class Activities is in read-only mode.", 423);
  let requestBody: unknown;
  try {
    requestBody = await readJsonBodyLimited(request, MAX_REQUEST_BODY_BYTES);
  } catch (cause) {
    if (cause instanceof RequestBodyTooLargeError) return error("Upload request is too large.", 413);
    if (cause instanceof InvalidRequestBodyError) return error("Enter valid upload details.", 400);
    return error("Enter valid upload details.", 400);
  }
  const parsed = inputSchema.safeParse(requestBody);
  if (!parsed.success) return error("Google Drive uploads must be larger than 3 MB and no larger than 5 TB per file.");
  const sessionVersion = "sessionVersion" in teacher && typeof teacher.sessionVersion === "number"
    ? teacher.sessionVersion : undefined;
  let prepared: {
    kind: "ok";
    subject: { id: string; gradeStatus: string };
    connection: DriveTokenConnection;
  } | { kind: "missing-class" | "locked-class" | "not-connected" };
  try {
    prepared = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      ...(sessionVersion !== undefined ? { sessionVersion } : {}),
      isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: parsed.data.subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, gradeStatus: true }
      });
      if (!subject) return { kind: "missing-class" as const };
      if (subject.gradeStatus !== "DRAFT") return { kind: "locked-class" as const };
      const connection = await tx.googleDriveConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
      });
      if (!connection) return { kind: "not-connected" as const };
      return { kind: "ok" as const, subject, connection };
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return error("Your teacher session or school membership is no longer active.", 401);
    }
    throw cause;
  }
  if (prepared.kind === "missing-class") return error("Class not found.", 404);
  if (prepared.kind === "locked-class") return error("Recall the class record to Draft before uploading class materials.", 409);
  if (prepared.kind === "not-connected") return error("Connect Google Drive before uploading files larger than 3 MB.", 409);
  const { subject, connection } = prepared;

  try {
    const token = await googleDriveAccessToken(connection, sessionVersion);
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
    console.error("Class activity Google Drive upload session failed:", cause);
    return error("Google Drive could not prepare the upload. Reconnect Drive or try again.", 502);
  }
}
