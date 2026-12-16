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
