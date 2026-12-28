import { del, put } from "@vercel/blob";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 3 * 1024 * 1024;

export async function POST(request: Request) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "Sign in to upload a profile image." }, { status: 401 });
  if (user.isDemo) return NextResponse.json({ error: "Demo accounts cannot upload profile or school images." }, { status: 423 });
  let form: FormData;
  try { form = await request.formData(); } catch { return NextResponse.json({ error: "Choose an image file." }, { status: 400 }); }
  const kind = form.get("kind");
  const file = form.get("file");
  if (kind !== "profile" && kind !== "school-logo" && kind !== "department-logo") return NextResponse.json({ error: "Choose a valid image type." }, { status: 400 });
  if (kind !== "profile" && user.role !== "TEACHER") return NextResponse.json({ error: "Only a teacher can update the school logo." }, { status: 403 });
  if (!(file instanceof File) || !IMAGE_TYPES.has(file.type) || file.size < 1 || file.size > MAX_BYTES) return NextResponse.json({ error: "Use a JPG, PNG, or WebP image up to 3 MB." }, { status: 400 });

  let pathname = "";
  try {
    const prefix = kind === "profile" ? `users/${user.id}/profile` : `schools/${user.schoolId}/${kind === "school-logo" ? "logo" : "department-logo"}`;
    const blob = await put(`${prefix}/${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`, file, {
      access: "private", addRandomSuffix: true, contentType: file.type, cacheControlMaxAge: 3600
    });
    pathname = blob.pathname;
    const previousPath = await withSchoolPrincipalContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role as "TEACHER" | "STUDENT",
      isDemo: user.isDemo
    }, async tx => {
      if (kind === "profile") {
        const current = await tx.user.findFirst({
          where: { id: user.id, schoolId: user.schoolId },
          select: { profileImagePath: true }
        });
        if (!current) throw new Error("PROFILE_MEDIA_TARGET_MISSING");
        const updated = await tx.user.updateMany({
          where: { id: user.id, schoolId: user.schoolId },
          data: { profileImagePath: pathname }
        });
        if (updated.count !== 1) throw new Error("PROFILE_MEDIA_TARGET_MISSING");
        return current.profileImagePath || null;
      }

      const field = kind === "school-logo" ? "logoPath" : "departmentLogoPath";
      const current = await tx.school.findUnique({
        where: { id: user.schoolId },
        select: { logoPath: true, departmentLogoPath: true }
      });
      if (!current) throw new Error("PROFILE_MEDIA_TARGET_MISSING");
      await tx.school.update({ where: { id: user.schoolId }, data: { [field]: pathname } });
      return current[field] || null;
    });
    if (previousPath && previousPath !== pathname) await del(previousPath).catch(() => undefined);
    return NextResponse.json({ ok: true, kind, pathname });
  } catch (error) {
    if (pathname) await del(pathname).catch(() => undefined);
    if (error instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school account is no longer authorized to update this image." }, { status: 403 });
    }
    if (error instanceof Error && error.message === "PROFILE_MEDIA_TARGET_MISSING") {
      return NextResponse.json({ error: "The profile or school image target no longer exists." }, { status: 404 });
    }
    const message = error instanceof Error ? error.message : "Image upload failed.";
    return NextResponse.json({ error: message.includes("BLOB_READ_WRITE_TOKEN") ? "Image storage is not configured yet. Add the Vercel Blob read/write token to this deployment." : "Image upload failed. Please try again." }, { status: 503 });
  }
}
