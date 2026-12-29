import { get } from "@vercel/blob";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { activityEnrollmentIdentity, activityHeaders } from "@/lib/class-activities";
import { createPortalFileDeliveryTelemetry } from "@/lib/portal-performance";
import {
  SchoolPrincipalContextError,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";

const json = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: activityHeaders });

export async function GET(request: Request) {
  const telemetry = createPortalFileDeliveryTelemetry("activity-file-download");
  const respond = (message: string, status: number) => {
    telemetry.setResponse(status);
    return json(message, status);
  };

  try {
    const sessionStartedAt = telemetry.startStage();
    const user = await getSession();
    telemetry.recordStage("session", sessionStartedAt);
    if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
      return respond("Unauthorized.", 401);
    }
    telemetry.setRole(user.role);

    const params = new URL(request.url).searchParams;
    const activityId = params.get("activityId");
    const pathname = params.get("pathname");
    if (!activityId || !pathname || pathname.length > 512) {
      return respond("File not found.", 404);
    }

    const lookupStartedAt = telemetry.startStage();
    const fileLookup = await telemetry.measureStage("lookup", () =>
      withSchoolSessionReadContextTransaction({
        id: user.id,
        schoolId: user.schoolId,
        role: user.role,
        sessionVersion: user.sessionVersion,
        isDemo: user.isDemo
      }, async tx => {
        let file: { pathname: string; filename: string; contentType: string } | undefined;
        if (user.role === "TEACHER") {
          const activity = await tx.classActivity.findFirst({
            where: {
              id: activityId,
              subject: { teacherId: user.id, schoolId: user.schoolId }
            },
            select: { id: true }
          });
          if (!activity) return undefined;

          const submissions = await tx.activitySubmission.findMany({
            where: { activityId },
            select: { files: true }
          });
          for (const submission of submissions) {
            if (!Array.isArray(submission.files)) continue;
            const match = submission.files.find((value): value is {
              pathname: string; filename: string; contentType: string
            } =>
              !!value && typeof value === "object" && !Array.isArray(value) &&
              "pathname" in value && value.pathname === pathname &&
              "filename" in value && "contentType" in value
            );
            if (match) {
              file = match;
              break;
            }
          }
        } else {
          const submission = await tx.activitySubmission.findFirst({
            where: {
              activityId,
              enrollment: { OR: activityEnrollmentIdentity(user) },
              activity: {
                subject: { schoolId: user.schoolId },
                AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: new Date() } }] }]
              }
            },
            select: { files: true }
          });
          if (submission && Array.isArray(submission.files)) {
            const match = submission.files.find((value): value is {
              pathname: string; filename: string; contentType: string
            } =>
              !!value && typeof value === "object" && !Array.isArray(value) &&
              "pathname" in value && value.pathname === pathname &&
              "filename" in value && "contentType" in value
            );
            if (match) file = match;
          }
        }
        return file;
      })
    ).then(file => ({ kind: "result" as const, file }))
      .catch(cause => {
        if (cause instanceof SchoolPrincipalContextError) {
          return { kind: "session-invalid" } as const;
        }
        throw cause;
      });
    telemetry.recordStage("lookup", lookupStartedAt);
    if (fileLookup.kind === "session-invalid") {
      return respond("Your school account is no longer active. Sign in again.", 401);
    }
    const file = fileLookup.file;
    if (!file) return respond("File not found.", 404);

    const providerStartedAt = telemetry.startStage();
    const blob = await get(file.pathname, { access: "private" });
    telemetry.recordStage("provider", providerStartedAt);
    if (!blob || blob.statusCode !== 200) return respond("File not found.", 404);

    const filename = file.filename.replace(/[\r\n"]/g, "_").slice(0, 180);
    telemetry.setResponse(200);
    // durationMs measures authorization and response setup, not the later stream transfer.
    return new Response(blob.stream, { status: 200, headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    } });
  } catch {
    return respond("The private file could not be retrieved.", 503);
  } finally {
    telemetry.finish();
  }
}
