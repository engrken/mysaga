import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSchoolAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

type Context = { params: Promise<{ schoolId: string }> };
const decisionSchema = z.object({ requestId: z.string().min(1).max(128), decision: z.enum(["APPROVE", "REJECT"]) });
class DirectoryRequestError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function GET(_request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json({ error: "School administrator access is required." }, { status: 403 });
  const requests = await prisma.studentDirectoryRequest.findMany({
    where: { schoolId, status: "PENDING" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50,
    select: {
      id: true, studentNumber: true, firstName: true, middleName: true, lastName: true,
      fullName: true, email: true, courseProgram: true, yearLevel: true, section: true, createdAt: true
    }
  });
  return NextResponse.json({ requests }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request, { params }: Context) {
  const { schoolId } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json({ error: "School administrator access is required." }, { status: 403 });
  const parsed = decisionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select a valid student request and decision." }, { status: 400 });

  try {
    const result = await prisma.$transaction(async tx => {
      const studentRequest = await tx.studentDirectoryRequest.findFirst({
        where: { id: parsed.data.requestId, schoolId, status: "PENDING" }
      });
      if (!studentRequest) throw new DirectoryRequestError("This request has already been reviewed or is not part of this school.", 409);

      if (parsed.data.decision === "REJECT") {
        const updated = await tx.studentDirectoryRequest.updateMany({
          where: { id: studentRequest.id, schoolId, status: "PENDING" },
          data: { status: "REJECTED", reviewedById: admin.id, reviewedAt: new Date() }
        });
        if (updated.count !== 1) throw new DirectoryRequestError("This request has already been reviewed. Refresh the list.", 409);
        await tx.auditEvent.create({
          data: { actorId: admin.id, action: "rejected student directory request", entity: "student-directory-request", entityId: studentRequest.id }
        });
        return { decision: "REJECTED" as const, studentNumber: studentRequest.studentNumber };
      }

      const [directoryConflict, accountConflict] = await Promise.all([
        tx.studentDirectory.findFirst({
          where: { schoolId, OR: [
            { studentNumber: { equals: studentRequest.studentNumber, mode: "insensitive" } },
            { email: { equals: studentRequest.email, mode: "insensitive" } }
          ] }, select: { studentNumber: true }
        }),
        tx.user.findFirst({
          where: { schoolId, role: "STUDENT", OR: [
            { studentNumber: { equals: studentRequest.studentNumber, mode: "insensitive" } },
            { email: { equals: studentRequest.email, mode: "insensitive" } }
          ] }, select: { id: true }
        })
      ]);
      if (directoryConflict) throw new DirectoryRequestError("A directory entry already uses this Student ID or email. Reconcile the existing record before approving.", 409);
      if (accountConflict) throw new DirectoryRequestError("A student account already uses this Student ID or email. Reconcile the existing account before approving.", 409);

      const updated = await tx.studentDirectoryRequest.updateMany({
        where: { id: studentRequest.id, schoolId, status: "PENDING" },
        data: { status: "APPROVED", reviewedById: admin.id, reviewedAt: new Date() }
      });
      if (updated.count !== 1) throw new DirectoryRequestError("This request has already been reviewed. Refresh the list.", 409);

      await tx.studentDirectory.create({
        data: {
          schoolId, studentNumber: studentRequest.studentNumber,
          firstName: studentRequest.firstName, middleName: studentRequest.middleName,
          lastName: studentRequest.lastName, fullName: studentRequest.fullName,
          email: studentRequest.email, courseProgram: studentRequest.courseProgram,
          yearLevel: studentRequest.yearLevel, section: studentRequest.section
        }
      });
      await tx.auditEvent.create({
        data: { actorId: admin.id, action: "approved student directory request and created directory record", entity: "student-directory-request", entityId: studentRequest.id }
      });
      return { decision: "APPROVED" as const, studentNumber: studentRequest.studentNumber };
    });
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof DirectoryRequestError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "A matching student directory record already exists. Refresh the roster and review the existing record." }, { status: 409 });
    }
    return NextResponse.json({ error: "Could not review this student request. Please refresh and try again." }, { status: 500 });
  }
}
