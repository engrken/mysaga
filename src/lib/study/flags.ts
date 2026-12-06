/**
 * AI Study Sets feature flags. Off by default in every environment.
 * A school must ALSO opt in (School.studyAiEnabled) before any student can use the feature.
 */
function envInt(name: string, fallback: number, max: number) {
  const parsed = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, max) : fallback;
}

export function studyFeatureEnabled() {
  return process.env.SAGA_STUDY_ENABLED === "true";
}

/** Drive as a source stays off until Google OAuth verification covers this use. */
export function studyDriveSourceEnabled() {
  return studyFeatureEnabled() && process.env.SAGA_STUDY_DRIVE_ENABLED === "true";
}

export function studyAiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY && process.env.SAGA_STUDY_MODEL);
}

export function studyDailyLimit(kind: "generate" | "explain") {
  return kind === "generate"
    ? envInt("SAGA_STUDY_DAILY_LIMIT", 5, 50)
    : envInt("SAGA_STUDY_EXPLAIN_DAILY_LIMIT", 20, 200);
}
