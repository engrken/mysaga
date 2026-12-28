import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { InvalidRequestBodyError, RequestBodyTooLargeError, readJsonBodyLimited } from "@/lib/request-body";
import { normalizeFacultyId } from "@/lib/account-identifiers";

const MAX_PROFILE_BODY_BYTES = 256 * 1024;

const schema = z.object({
  fullName: z.string().trim().min(2).max(120),
  facultyId: z.string().trim().max(40).optional(),
  positionTitle: z.string().trim().min(1).max(120).optional(),
  schoolAddress: z.string().trim().max(300).optional(),
  departmentName: z.string().trim().max(160).optional(),
  notedByName: z.string().trim().min(1).max(120).optional(),
  notedByPosition: z.string().trim().min(1).max(120).optional(),
  isoHeaderConfig: z.object({
    organizationAddress: z.string().trim().max(300),
    formName: z.string().trim().max(120),
    formNo: z.string().trim().max(80),
    effectivity: z.string().trim().max(80),
    issuingOffice: z.string().trim().max(120),
    revisionNo: z.string().trim().max(40),
    eomsTitle: z.string().trim().max(160),
    isoStandard: z.string().trim().max(80),
    affiliationLine1: z.string().trim().max(240),
    affiliationLine2: z.string().trim().max(240)
  }).optional(),
  defaultGradeSheetComponents: z.array(z.object({ name: z.string().trim().min(1).max(4000), percentage: z.number().min(0).max(100) })).min(1).max(30).optional()
});

export async function PATCH(request: Request) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sessionVersion = "sessionVersion" in user && typeof user.sessionVersion === "number" ? user.sessionVersion : undefined;
  if (user.isDemo) {
    return NextResponse.json({ error: "Demo accounts cannot save profile changes." }, { status: 423 });
  }
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, MAX_PROFILE_BODY_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: "Profile update is too large." }, { status: 413 });
    }
    if (error instanceof InvalidRequestBodyError) {
      return NextResponse.json({ error: "Enter a valid profile update." }, { status: 400 });
    }
    return NextResponse.json({ error: "Enter a valid profile update." }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid full name and Faculty ID." }, { status: 400 });
  if (parsed.data.defaultGradeSheetComponents && new Set(parsed.data.defaultGradeSheetComponents.map(item => item.name.toLocaleLowerCase())).size !== parsed.data.defaultGradeSheetComponents.length) return NextResponse.json({ error: "Default grading categories must be unique." }, { status: 400 });

  if ((parsed.data.facultyId !== undefined || parsed.data.positionTitle !== undefined || parsed.data.notedByName !== undefined || parsed.data.notedByPosition !== undefined || parsed.data.schoolAddress !== undefined || parsed.data.departmentName !== undefined || parsed.data.isoHeaderConfig !== undefined || parsed.data.defaultGradeSheetComponents !== undefined) && user.role !== "TEACHER") {
    return NextResponse.json({ error: "Only faculty accounts can edit faculty and school letterhead details." }, { status: 403 });
  }
  const facultyId = parsed.data.facultyId === undefined
    ? undefined : normalizeFacultyId(parsed.data.facultyId);
  if (parsed.data.facultyId !== undefined && !facultyId) {
    return NextResponse.json({
      error: "Faculty ID must contain 3–40 letters, numbers, hyphens, periods, underscores, or slashes."
    }, { status: 400 });
  }
  // These are display-column selections with weights inherited from Grading Setup.
  // A teacher may save a subset, so the displayed weights do not need to total 100%.
  const changedFacultyId = facultyId !== undefined && facultyId !== user.facultyId;

  try {
    const updated = await withSchoolPrincipalContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role as "TEACHER" | "STUDENT",
      ...(sessionVersion !== undefined ? { sessionVersion } : {}),
      isDemo: user.isDemo
    }, async tx => {
      const result = await tx.user.updateMany({
        where: { id: user.id, schoolId: user.schoolId },
        data: {
          fullName: parsed.data.fullName,
          ...(facultyId !== undefined ? { facultyId } : {}),
          ...(parsed.data.positionTitle !== undefined ? { positionTitle: parsed.data.positionTitle || null } : {}),
          ...(parsed.data.notedByName !== undefined ? { notedByName: parsed.data.notedByName || null } : {}),
          ...(parsed.data.notedByPosition !== undefined ? { notedByPosition: parsed.data.notedByPosition || null } : {})
        }
      });
      if (result.count && changedFacultyId) await tx.auditEvent.create({
        data: {
          actorId: user.id,
          action: "updated Faculty ID",
          entity: "user",
          entityId: user.id
        }
      });
      if (result.count && parsed.data.defaultGradeSheetComponents !== undefined) await tx.user.update({ where: { id: user.id }, data: { defaultGradeSheetComponents: JSON.stringify(parsed.data.defaultGradeSheetComponents) } });
      if (result.count && (parsed.data.schoolAddress !== undefined || parsed.data.departmentName !== undefined || parsed.data.isoHeaderConfig !== undefined)) await tx.school.update({
        where: { id: user.schoolId },
        data: {
          ...(parsed.data.schoolAddress !== undefined ? { address: parsed.data.schoolAddress || null } : {}),
          ...(parsed.data.departmentName !== undefined ? { departmentName: parsed.data.departmentName || null } : {}),
          ...(parsed.data.isoHeaderConfig !== undefined ? { isoHeaderConfig: JSON.stringify(parsed.data.isoHeaderConfig) } : {})
        }
      });
      return result;
    });
    if (!updated.count) return NextResponse.json({ error: "Profile not found." }, { status: 404 });
    return NextResponse.json({ ok: true, facultyId: facultyId ?? user.facultyId });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school account is no longer authorized to update this profile." }, { status: 403 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({
        error: "This Faculty ID is already in use by another teacher at your school."
      }, { status: 409 });
    }
    return NextResponse.json({ error: "Unable to update your profile. Please try again." }, { status: 500 });
  }
}
