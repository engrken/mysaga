import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

const PIN_PATTERN = /^\d{6}$/;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const DIGEST_CONTEXT = "saga-live-quiz-join-code:v1:";

function assertSecret(secret: string) {
  if (typeof secret !== "string" || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("SAGA_LIVE_QUIZ_JOIN_CODE_SECRET must contain at least 32 bytes.");
  }
}

export function isValidLiveQuizJoinCode(value: unknown): value is string {
  return typeof value === "string" && PIN_PATTERN.test(value);
}

/**
 * Generate a uniformly distributed six-digit PIN.
 * The returned PIN is shown once to the host; only its HMAC digest should be stored.
 */
export function generateLiveQuizJoinCode(): string {
  return randomInt(0, 1_000_000).toString(10).padStart(6, "0");
}

/**
 * HMAC prevents a database-only disclosure from becoming a practical offline
 * brute-force lookup against the small six-digit PIN space.
 */
export function digestLiveQuizJoinCode(code: string, secret: string): string {
  assertSecret(secret);
  if (!isValidLiveQuizJoinCode(code)) {
    throw new Error("A Live Quiz join code must contain exactly six digits.");
  }

  return createHmac("sha256", secret)
    .update(DIGEST_CONTEXT + code, "utf8")
    .digest("hex");
}

export function verifyLiveQuizJoinCode(
  code: unknown,
  storedDigest: unknown,
  secret: string
): boolean {
  assertSecret(secret);
  if (!isValidLiveQuizJoinCode(code) ||
      typeof storedDigest !== "string" ||
      !DIGEST_PATTERN.test(storedDigest)) {
    return false;
  }

  const expected = Buffer.from(digestLiveQuizJoinCode(code, secret), "hex");
  const actual = Buffer.from(storedDigest, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
