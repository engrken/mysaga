import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";

function authThrottleKey(request: Request, identity: string, scope: "network" | "identity") {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update(`${identity.toLowerCase()}|${scope === "identity" ? "all-networks" : forwarded}`).digest("hex");
}

export async function getAuthThrottleState(request: Request, identity: string, scope: "network" | "identity" = "network") {
  const key = authThrottleKey(request, identity, scope);
  const now = new Date();
  const entry = await prisma.authThrottle.findUnique({ where: { key } });
  if (!entry || entry.resetAt <= now) {
    if (entry) await prisma.authThrottle.deleteMany({ where: { key, resetAt: { lte: now } } });
    return { key, attempts: 0, resetAt: null as Date | null };
  }
  return { key, attempts: entry.attempts, resetAt: entry.resetAt };
}

export async function checkAuthThrottle(request: Request, identity: string, limit: number, windowMs = 15 * 60 * 1000, scope: "network" | "identity" = "network") {
  const digest = authThrottleKey(request, identity, scope);
  const now = new Date();
  await prisma.authThrottle.deleteMany({ where: { key: digest, resetAt: { lte: now } } });
  const entry = await prisma.authThrottle.upsert({
    where: { key: digest }, create: { key: digest, attempts: 1, resetAt: new Date(now.getTime() + windowMs) },
    update: { attempts: { increment: 1 } }
  });
  return { allowed: entry.attempts <= limit, key: digest };
}

export async function clearAuthThrottle(key: string) {
  await prisma.authThrottle.deleteMany({ where: { key } });
}
