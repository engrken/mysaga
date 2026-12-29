import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityHeaders } from "@/lib/class-activities";
import { getGoogleDriveFile } from "@/lib/google-drive";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited } from "@/lib/request-body";
import {
  SchoolPrincipalContextError,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inputSchema = z.object({
  subjectId: z.string().trim().min(1).max(128),
  fileId: z.string().trim().min(5).max(256)
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) return error("Cross-origin uploads are not allowed.", 403);
  const teacher = await getSession();
  if (!teacher || teacher.role !== "TEACHER") return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot attach Drive files.", 423);
  if (!assertActivitiesWritable("teacher")) return error("Class Activities is in read-only mode.", 423);

  let raw: unknown;
  try {
    raw = await readJsonBodyLimited(request, 4 * 1024);
  } catch {
    return error("Google Drive did not return a valid file identifier.", 400);
  }
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return error("Google Drive did not return a valid file identifier.");

  try {
    const scope = await withSchoolSessionReadContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: teacher.role,
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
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
      if (!connection) return { kind: "no-drive" as const };
      return { kind: "ready" as const, subject, connection };
    });

    if (scope.kind === "missing") return error("Class not found.", 404);
    if (scope.kind === "locked") return error("Recall the class record to Draft before attaching class materials.", 409);
    if (scope.kind === "no-drive") return error("Connect Google Drive before attaching this file.", 409);

    const file = await getGoogleDriveFile(scope.connection, parsed.data.fileId);
    const properties = file.appProperties ?? {};
    if (
      properties.sagaSchoolId !== teacher.schoolId ||
      properties.sagaClassId !== scope.subject.id ||
      properties.sagaTeacherId !== teacher.id ||
      properties.sagaPurpose !== "class-activity-material"
    ) return error("This Drive file was not uploaded by this teacher for this class.", 403);
    const fileSize = Number(file.size);
    if (!Number.isSafeInteger(fileSize) || fileSize <= 3 * 1024 * 1024 || fileSize > 5_120_000_000_000) {
      return error("Google Drive returned an invalid file size.", 422);
    }
    return reply({
      id: file.id,
      name: file.name,
      url: file.webViewLink || "https://drive.google.com/file/d/" + encodeURIComponent(file.id) + "/view",
      driveFileId: file.id,
      storageProvider: "GOOGLE_DRIVE",
      fileType: file.mimeType,
      sizeBytes: fileSize
    }, 201);
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return error("Your school account is no longer active. Sign in again.", 401);
    }
    const status = cause && typeof cause === "object" && "status" in cause ? Number((cause as { status?: unknown }).status) : 0;
    if (status === 400 || status === 403) {
      return error("Google Drive could not grant restricted access to linked students. Reconnect Drive and try again.", 403);
    }
    console.error("Class activity Drive attachment verification failed:", cause);
    return error("The Drive upload completed, but SAGA could not verify or share the file.", 502);
  }
}
