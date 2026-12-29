import { get } from "@vercel/blob";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  SchoolPrincipalContextError,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSession();
  if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return NextResponse.json({ error: "Sign in to view this image." }, { status: 401 });
  }

  const pathname = new URL(request.url).searchParams.get("pathname")?.trim() || "";
  if (!pathname || pathname.length > 512 || pathname.includes("..") || pathname.includes("\\") ||
      /[\\u0000-\\u001f\\u007f]/.test(pathname)) {
    return NextResponse.json({ error: "Image not found." }, { status: 404 });
  }

  try {
    const allowed = await withSchoolSessionReadContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role,
      sessionVersion: user.sessionVersion,
      isDemo: user.isDemo
    }, async tx => {
      if (pathname.startsWith(`users/${user.id}/profile/`)) {
        const current = await tx.user.findFirst({
          where: { id: user.id, schoolId: user.schoolId, role: user.role, disabledAt: null },
          select: { profileImagePath: true }
        });
        return current?.profileImagePath === pathname;
      }

      if (pathname.startsWith(`schools/${user.schoolId}/logo/`) ||
          pathname.startsWith(`schools/${user.schoolId}/department-logo/`)) {
        const current = await tx.school.findUnique({
          where: { id: user.schoolId },
          select: { logoPath: true, departmentLogoPath: true }
        });
        return current?.logoPath === pathname || current?.departmentLogoPath === pathname;
      }
      return false;
    });

    if (!allowed) return NextResponse.json({ error: "Image not found." }, { status: 404 });
    const blob = await get(pathname, { access: "private" });
    if (!blob || blob.statusCode !== 200) {
      return NextResponse.json({ error: "Image not found." }, { status: 404 });
    }

    const contentType = blob.blob.contentType || "application/octet-stream";
    if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
      return NextResponse.json({ error: "Image not found." }, { status: 404 });
    }
    return new NextResponse(blob.stream, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Vary": "Cookie"
      }
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school account is no longer active. Sign in again." }, { status: 401 });
    }
    return NextResponse.json({ error: "Image could not be loaded." }, { status: 503 });
  }
}
