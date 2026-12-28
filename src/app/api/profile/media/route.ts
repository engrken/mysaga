import { del, put } from "@vercel/blob";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_BYTES + 64 * 1024;

class MediaRequestBodyTooLargeError extends Error {}
class InvalidMediaRequestBodyError extends Error {}

async function readRequestBodyLimited(request: Request): Promise<ArrayBuffer> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) throw new InvalidMediaRequestBodyError();
    const declaredBytes = Number(declaredLength);
    if (!Number.isSafeInteger(declaredBytes)) throw new InvalidMediaRequestBodyError();
    if (declaredBytes > MAX_REQUEST_BYTES) throw new MediaRequestBodyTooLargeError();
  }

  const reader = request.body?.getReader();
  if (!reader) throw new InvalidMediaRequestBodyError();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_REQUEST_BYTES) {
        try { await reader.cancel(); } catch { /* best-effort request cancellation */ }
        throw new MediaRequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const buffer = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(buffer);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return buffer;
}

export async function POST(request: Request) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "Sign in to upload a profile image." }, { status: 401 });
  const sessionVersion = "sessionVersion" in user && typeof user.sessionVersion === "number" ? user.sessionVersion : undefined;
  if (user.isDemo) return NextResponse.json({ error: "Demo accounts cannot upload profile or school images." }, { status: 423 });
  let form: FormData;
  try {
    const body = await readRequestBodyLimited(request);
    const boundedRequest = new Request(request.url, {
      method: "POST",
      headers: request.headers,
      body
    });
    form = await boundedRequest.formData();
  } catch (error) {
    if (error instanceof MediaRequestBodyTooLargeError) {
      return NextResponse.json({ error: "Image upload request is too large." }, { status: 413 });
    }
    return NextResponse.json({ error: "Choose a valid image file." }, { status: 400 });
  }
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
      ...(sessionVersion !== undefined ? { sessionVersion } : {}),
      isDemo: user.isDemo
    }, async tx => {
      if (kind === "profile") {
        // Serialize replacements for this exact account. Without the row lock,
        // two concurrent uploads could delete the Blob path committed by the other.
        const currentRows = await tx.$queryRaw<Array<{ profileImagePath: string | null }>>`
          SELECT "profileImagePath"
          FROM "User"
          WHERE "id" = ${user.id} AND "schoolId" = ${user.schoolId}
          FOR UPDATE
        `;
        const current = currentRows[0];
        if (!current) throw new Error("PROFILE_MEDIA_TARGET_MISSING");
        const updated = await tx.user.updateMany({
          where: { id: user.id, schoolId: user.schoolId },
          data: { profileImagePath: pathname }
        });
        if (updated.count !== 1) throw new Error("PROFILE_MEDIA_TARGET_MISSING");
        return current.profileImagePath || null;
      }

      const field = kind === "school-logo" ? "logoPath" : "departmentLogoPath";
      // School branding replacements share one lock so logo and department-logo
      // operations cannot race while reading the old paths.
      const currentRows = await tx.$queryRaw<Array<{
        logoPath: string | null;
        departmentLogoPath: string | null;
      }>>`
        SELECT "logoPath", "departmentLogoPath"
        FROM "School"
        WHERE "id" = ${user.schoolId}
        FOR UPDATE
      `;
      const current = currentRows[0];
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
