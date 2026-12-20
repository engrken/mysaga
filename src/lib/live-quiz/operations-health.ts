export type LiveQuizOperationsHealthState =
  | "CONFIGURED_UNVERIFIED"
  | "DISABLED"
  | "BLOCKED"
  | "ATTENTION"
  | "CRITICAL";

export type LiveQuizOperationsHealthInput = {
  runtimeEnabled: boolean;
  providerConfigured: boolean;
  deadLetterCount: number;
  expiredClaimCount: number;
  oldestPendingAt: Date | string | null;
  now?: Date | number;
};

export function getLiveQuizOperationsHealth(input: LiveQuizOperationsHealthInput): {
  state: LiveQuizOperationsHealthState;
  message: string;
} {
  if (input.deadLetterCount > 0) {
    return {
      state: "CRITICAL",
      message: input.deadLetterCount + " notification(s) are dead-lettered and require operator review."
    };
  }

  if (input.expiredClaimCount > 0) {
    return {
      state: "ATTENTION",
      message: input.expiredClaimCount + " notification claim(s) exceeded the 30-second worker lease."
    };
  }

  if (input.oldestPendingAt) {
    const pendingAt = input.oldestPendingAt instanceof Date
      ? input.oldestPendingAt.getTime()
      : Date.parse(input.oldestPendingAt);
    const now = input.now instanceof Date
      ? input.now.getTime()
      : typeof input.now === "number" ? input.now : Date.now();
    if (Number.isFinite(pendingAt) && now - pendingAt >= 120_000) {
      return {
        state: "ATTENTION",
        message: "The oldest notification has remained unpublished for at least two minutes."
      };
    }
  }

  if (!input.runtimeEnabled) {
    return {
      state: "DISABLED",
      message: "The Live Quiz runtime kill switch is off. No classroom notification dispatch is expected."
    };
  }

  if (!input.providerConfigured) {
    return {
      state: "BLOCKED",
      message: "The shared notification provider is not configured. The Live Quiz runtime must remain disabled."
    };
  }

  return {
    state: "CONFIGURED_UNVERIFIED",
    message: "Runtime and provider credential variables are present, but live publish/subscribe and outage recovery have not been verified."
  };
}
