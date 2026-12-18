import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const updateSchema = z.object({ userId: z.string().min(1).max(128), canManage: z.boolean() });

export async function GET() {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!teacher.isSchoolAdmin && !teacher.isTenantManager) return NextResponse.json({ error: "Only a school administrator can authorize faculty publishers." }, { status: 403, headers });
  const teachers = await prisma.user.findMany({
    where: { schoolId: teacher.schoolId, role: "TEACHER", isSchoolAdmin: false, disabledAt: null },
    orderBy: { fullName: "asc" },
    select: { id: true, fullName: true, email: true, canManageSchoolAnnouncements: true }
  });
  return NextResponse.json({ teachers }, { headers });
}

export async function PATCH(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!teacher.isSchoolAdmin && !teacher.isTenantManager) return NextResponse.json({ error: "Only a school administrator can authorize faculty publishers." }, { status: 403, headers });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid faculty account and permission." }, { status: 400, headers });
  const result = await prisma.user.updateMany({
    where: { id: parsed.data.userId, schoolId: teacher.schoolId, role: "TEACHER", isSchoolAdmin: false, disabledAt: null },
    data: { canManageSchoolAnnouncements: parsed.data.canManage }
  });
  if (!result.count) return NextResponse.json({ error: "Teacher not found in this school." }, { status: 404, headers });
  return NextResponse.json({ ok: true }, { headers });
}
