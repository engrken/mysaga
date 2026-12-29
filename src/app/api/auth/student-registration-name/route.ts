import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { withPublicStudentRegistrationNameContextTransaction } from "@/lib/tenant-context";
import { checkAuthThrottle } from "@/lib/rate-limit";

const lookupSchema = z.object({
  schoolId: z.string().trim().min(1).max(128),
  studentNumber: z.string().trim().min(1).max(40),
  email: z.string().trim().email().max(200)
});

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 2048);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    const message = tooLarge ? "The student lookup request is too large." : "Enter your school, Student ID, and registered email.";
    return NextResponse.json({ error: message }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = lookupSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter your school, Student ID, and registered email." }, { status: 400 });
  }

  const schoolId = parsed.data.schoolId;
  const studentNumber = parsed.data.studentNumber.trim().toLocaleUpperCase("en");
  const email = parsed.data.email.trim().toLocaleLowerCase("en");
  const [networkThrottle, identityThrottle] = await Promise.all([
    checkAuthThrottle(request, "student-registration-name:network", 60, 60_000),
    checkAuthThrottle(request, "student-registration-name:" + schoolId + ":" + studentNumber + ":" + email, 12, 60 * 60_000, "identity")
  ]);
  if (!networkThrottle.allowed || !identityThrottle.allowed) {
    return NextResponse.json({ error: "Too many name lookups. Wait a while and try again." }, { status: 429 });
  }

  const profile = await withPublicStudentRegistrationNameContextTransaction(
    { schoolId, studentNumber, email },
    tx => tx.studentDirectory.findUnique({
      where: { schoolId_studentNumber: { schoolId, studentNumber } },
      select: { fullName: true, email: true }
    })
  );
  if (!profile || profile.email.trim().toLocaleLowerCase("en") !== email || !profile.fullName.trim()) {
    return NextResponse.json({ error: "No matching school record was found." }, {
      status: 404,
      headers: { "Cache-Control": "private, no-store" }
    });
  }

  return NextResponse.json({ fullName: profile.fullName }, {
    headers: { "Cache-Control": "private, no-store" }
  });
}
