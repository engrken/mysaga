import { timingSafeEqual } from "node:crypto";

/**
 * Validate the private bearer credential for the Live Quiz outbox drain route.
 * This must only run on the Node.js server and must never be exposed to clients.
 */
export function isAuthorizedLiveQuizOutboxRequest(
  request: Request,
  secret: string | undefined = process.env.CRON_SECRET
): boolean {
  const supplied = request.headers.get("authorization") || "";
  const expected = secret ? "Bearer " + secret : "";
  if (!secret || Buffer.byteLength(supplied) !== Buffer.byteLength(expected)) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}
