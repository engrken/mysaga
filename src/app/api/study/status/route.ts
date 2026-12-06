import { NextResponse } from "next/server";
import { requireStudyStudent } from "@/lib/study/access";
import { studyAiConfigured, studyDriveSourceEnabled } from "@/lib/study/flags";
import { readStudyQuota } from "@/lib/study/quota";

/** Foundation route: proves flag + role + school opt-in wiring and reports quota. */
export async function GET() {
  const gate = await requireStudyStudent();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });

  const [generate, explain] = await Promise.all([
    readStudyQuota(gate.student.id, "generate"),
    readStudyQuota(gate.student.id, "explain")
  ]);
  return NextResponse.json(
    {
      enabled: true,
      aiConfigured: studyAiConfigured(),
      driveSourceEnabled: studyDriveSourceEnabled(),
      quota: { generate, explain }
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
