export type SubmissionStatus = "AWAITING_REVIEW" | "GRADED" | "RESUBMITTED" | "CLOSED";

export function deriveSubmissionStatus(input: {
  closed?: boolean;
  graded?: boolean;
  revision?: number | null;
}): SubmissionStatus {
  if (input.closed) return "CLOSED";
  if (input.graded) return "GRADED";
  if ((input.revision ?? 1) > 1) return "RESUBMITTED";
  return "AWAITING_REVIEW";
}

export function submissionStatusLabel(status: SubmissionStatus): string {
  switch (status) {
    case "AWAITING_REVIEW": return "Awaiting review";
    case "GRADED": return "Graded";
    case "RESUBMITTED": return "Resubmitted";
    case "CLOSED": return "Closed";
  }
}
