import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { hashClassJoinCode, normalizeClassJoinCode } from "@/lib/class-invite-code";

const previewSchema = z.object({ code: z.string().trim().min(12).max(32) });
function responseError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "private, no-store" } });
}
export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 2048);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    const message = tooLarge ? "The invitation request is too large." : "Enter a valid 12-character class invitation code.";
    return responseError(message, tooLarge ? 413 : 400);
  }
  const parsed = previewSchema.safeParse(rawBody);
  if (!parsed.success) return responseError("Enter a valid 12-character class invitation code.", 400);
  const code = normalizeClassJoinCode(parsed.data.code);
  if (!code) return responseError("Enter a valid 12-character class invitation code.", 400);
  const digest = hashClassJoinCode(code);
  const [networkThrottle, codeThrottle] = await Promise.all([
    checkAuthThrottle(request, "class-invitation-preview:network", 40, 60_000),
    checkAuthThrottle(request, "class-invitation-preview:" + digest, 8, 60 * 60_000, "identity")
  ]);
  if (!networkThrottle.allowed || !codeThrottle.allowed) return responseError("Too many invitation checks. Wait a while and try again.", 429);
  const subject = await prisma.subject.findFirst({
    where: { joinCodeHash: digest, joinCodeExpiresAt: { gt: new Date() }, gradeStatus: "DRAFT" },
    select: { code: true, title: true, joinCodeExpiresAt: true, school: { select: { id: true, name: true, isActive: true } } }
  });
  if (!subject || !subject.school.isActive) return responseError("This invitation is invalid, expired, or no longer accepting students. Ask your teacher for a new code.", 404);
  return NextResponse.json({
    class: { code: subject.code, title: subject.title },
    school: { id: subject.school.id, name: subject.school.name },
    expiresAt: subject.joinCodeExpiresAt
  }, { headers: { "Cache-Control": "private, no-store" } });
}
