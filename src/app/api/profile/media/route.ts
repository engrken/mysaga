import { del, put } from "@vercel/blob";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { isCrossOriginMutation } from "@/lib/request-origin";
import {
  InvalidRequestBodyError,
  readFormDataBodyLimited,
  RequestBodyTooLargeError
} from "@/lib/request-body";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_BYTES + 64 * 1024;

export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin account changes are not allowed." }, { status: 403 });
  }
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "Sign in to upload an image." }, { status: 401 });
  if (user.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });

  let form: FormData;
  try {
    form = await readFormDataBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({
      error: tooLarge ? "The image request is too large." : "Choose a valid image file."
    }, { status: tooLarge ? 413 : 400 });
  }

  const kind = form.get("kind");
  const file = form.get("file");
  if (kind !== "profile" && kind !== "school-logo" && kind !== "department-logo") {
    return NextResponse.json({ error: "Choose a valid image type." }, { status: 400 });
  }
  if (kind !== "profile" && user.role !== "TEACHER") {
    return NextResponse.json({ error: "Only a teacher can update the school logo." }, { status: 403 });
  }
  if (!(file instanceof File) || !IMAGE_TYPES.has(file.type) ||
      file.size < 1 || file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Use a JPG, PNG, or WebP image up to 3 MB." }, { status: 400 });
  }

  let pathname = "";
  try {
    const prefix = kind === "profile"
      ? `users/${user.id}/profile`
      : `schools/${user.schoolId}/${kind === "school-logo" ? "logo" : "department-logo"}`;
    const blob = await put(
      `${prefix}/${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`,
      file,
      { access: "private", addRandomSuffix: true, contentType: file.type, cacheControlMaxAge: 3600 }
    );
    pathname = blob.pathname;

    const previousPath = await withSchoolPrincipalContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role,
      sessionVersion: user.sessionVersion,
      isDemo: false
    }, async tx => {
      if (kind === "profile") {
        const current = await tx.user.findFirst({
          where: { id: user.id, schoolId: user.schoolId, role: user.role, disabledAt: null },
          select: { profileImagePath: true }
        });
        if (!current) throw new SchoolPrincipalContextError();
        const updated = await tx.user.updateMany({
          where: { id: user.id, schoolId: user.schoolId, role: user.role, disabledAt: null },
          data: { profileImagePath: pathname }
        });
        if (updated.count !== 1) throw new SchoolPrincipalContextError();
        return current.profileImagePath;
      }

      const current = await tx.school.findUnique({
        where: { id: user.schoolId },
        select: { logoPath: true, departmentLogoPath: true }
      });
      if (!current) throw new SchoolPrincipalContextError();
      const field = kind === "school-logo" ? "logoPath" : "departmentLogoPath";
      const previous = current[field];
      await tx.school.update({
        where: { id: user.schoolId },
        data: { [field]: pathname }
      });
      return previous;
    });

    if (previousPath && previousPath !== pathname) await del(previousPath).catch(() => undefined);
    return NextResponse.json({ ok: true, kind, pathname });
  } catch (error) {
    if (pathname) await del(pathname).catch(() => undefined);
    if (error instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your session changed. Sign in again before updating media." }, { status: 401 });
    }
    return NextResponse.json({ error: "Image upload failed. Please try again." }, { status: 503 });
  }
}
