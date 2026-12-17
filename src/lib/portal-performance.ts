import { randomUUID } from "node:crypto";

export type PortalFileDeliveryEvent =
  | "submission-file-download"
  | "activity-file-download";

export type PortalActorRole = "TEACHER" | "STUDENT" | "UNKNOWN";
export type PortalDeliveryStage = "session" | "lookup" | "provider";
export type PortalDeliveryOutcome = "success" | "rejected" | "error";

const eventLabels: Record<PortalFileDeliveryEvent, string> = {
  "submission-file-download": "saga.submission_file_download",
  "activity-file-download": "saga.activity_file_download"
};

function elapsedMs(startedAt: number) {
  if (!Number.isFinite(startedAt)) return null;
  return Math.max(0, Math.round((performance.now() - startedAt) * 10) / 10);
}

export function createPortalFileDeliveryTelemetry(event: PortalFileDeliveryEvent) {
  const startedAt = performance.now();
  const requestId = randomUUID();
  let role: PortalActorRole = "UNKNOWN";
  let outcome: PortalDeliveryOutcome = "success";
  let statusCode = 200;
  let finished = false;
  const durations: Record<PortalDeliveryStage, number | null> = {
    session: null,
    lookup: null,
    provider: null
  };

  return {
    startStage() {
      return performance.now();
    },
    recordStage(stage: PortalDeliveryStage, stageStartedAt: number) {
      durations[stage] = elapsedMs(stageStartedAt);
    },
    setRole(value: Exclude<PortalActorRole, "UNKNOWN">) {
      role = value;
    },
    setResponse(status: number) {
      statusCode = Number.isInteger(status) && status >= 100 && status <= 599 ? status : 500;
      outcome = statusCode >= 500 ? "error" : statusCode >= 400 ? "rejected" : "success";
    },
    finish() {
      if (finished) return;
      finished = true;

      // Keep this event deliberately aggregate-only. Never add actor, school,
      // class, activity, submission, attachment, filename, object-key, URL,
      // signed-URL, provider-response, or exception fields.
      console.info("[saga:performance] file-delivery", JSON.stringify({
        event: eventLabels[event],
        requestId,
        role,
        outcome,
        statusCode,
        durationMs: elapsedMs(startedAt),
        sessionMs: durations.session,
        lookupMs: durations.lookup,
        providerMs: durations.provider
      }));
    }
  };
}


export type PortalFileUploadUrlEvent =
  | "submission-upload-url"
  | "activity-attachment-upload-url"
  | "lms-lesson-upload-url"
  | "lms-quiz-response-upload-url"
  | "lms-content-image-upload-url"
  | "class-chat-attachment-upload-url";

const uploadUrlEventLabels: Record<PortalFileUploadUrlEvent, string> = {
  "submission-upload-url": "saga.submission_upload_url",
  "activity-attachment-upload-url": "saga.activity_attachment_upload_url",
  "lms-lesson-upload-url": "saga.lms_lesson_upload_url",
  "lms-quiz-response-upload-url": "saga.lms_quiz_response_upload_url",
  "lms-content-image-upload-url": "saga.lms_content_image_upload_url",
  "class-chat-attachment-upload-url": "saga.class_chat_attachment_upload_url"
};

function createPortalPerformanceTelemetry(logType: "file-delivery" | "file-upload-url", event: string) {
  const startedAt = performance.now();
  const requestId = randomUUID();
  let role: PortalActorRole = "UNKNOWN";
  let outcome: PortalDeliveryOutcome = "success";
  let statusCode = 200;
  let finished = false;
  const durations: Record<PortalDeliveryStage, number | null> = {
    session: null,
    lookup: null,
    provider: null
  };

  const recordStage = (stage: PortalDeliveryStage, stageStartedAt: number) => {
    durations[stage] = elapsedMs(stageStartedAt);
  };

  return {
    startStage() {
      return performance.now();
    },
    recordStage,
    async measureStage<T>(stage: PortalDeliveryStage, operation: () => T | Promise<T>): Promise<T> {
      const stageStartedAt = performance.now();
      try {
        return await operation();
      } finally {
        recordStage(stage, stageStartedAt);
      }
    },
    setRole(value: Exclude<PortalActorRole, "UNKNOWN">) {
      role = value;
    },
    setResponse(status: number) {
      statusCode = Number.isInteger(status) && status >= 100 && status <= 599 ? status : 500;
      outcome = statusCode >= 500 ? "error" : statusCode >= 400 ? "rejected" : "success";
    },
    finish() {
      if (finished) return;
      finished = true;

      // Keep this event deliberately aggregate-only. Never add actor, school,
      // class, activity, submission, attachment, filename, object-key, URL,
      // signed-URL, provider-response, or exception fields.
      console.info("[saga:performance] " + logType, JSON.stringify({
        event,
        requestId,
        role,
        outcome,
        statusCode,
        durationMs: elapsedMs(startedAt),
        sessionMs: durations.session,
        lookupMs: durations.lookup,
        providerMs: durations.provider
      }));
    }
  };
}

export function createPortalFileUploadUrlTelemetry(event: PortalFileUploadUrlEvent) {
  return createPortalPerformanceTelemetry("file-upload-url", uploadUrlEventLabels[event]);
}

export type PortalFileUploadUrlTelemetry = ReturnType<typeof createPortalFileUploadUrlTelemetry>;

/**
 * Wrap an existing upload-URL handler so every returned response and uncaught
 * failure emits one aggregate-only completion event. The handler's response
 * body, status, headers, authorization and storage behavior remain unchanged.
 */
export async function withPortalFileUploadUrlTelemetry<T extends Response>(
  event: PortalFileUploadUrlEvent,
  handler: (telemetry: PortalFileUploadUrlTelemetry) => Promise<T>
): Promise<T> {
  const telemetry = createPortalFileUploadUrlTelemetry(event);
  try {
    const response = await handler(telemetry);
    telemetry.setResponse(response.status);
    return response;
  } catch (cause) {
    telemetry.setResponse(500);
    throw cause;
  } finally {
    telemetry.finish();
  }
}
