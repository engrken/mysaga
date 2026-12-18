import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import GoogleChatSpacesHub from "@/components/GoogleChatSpacesHub";

type Props = { params: Promise<{ schoolId: string }> };

export default async function GoogleChatPage({ params }: Props) {
  const { schoolId } = await params;
  const user = await getSession();
  if (!user) redirect("/login");
  if (user.role !== "TEACHER" && user.role !== "STUDENT") redirect("/" + encodeURIComponent(user.school.slug) + "/overview");
  if (schoolId !== user.school.slug) redirect("/" + encodeURIComponent(user.school.slug) + "/google-chat");
  const [period] = await Promise.all([
    prisma.school.findUnique({ where: { id: user.schoolId }, select: { activeAcademicYear: true, activeTerm: true } })
  ]);
  const academicYear = period?.activeAcademicYear ?? "2026-2027";
  const term = period?.activeTerm ?? "1st Semester";
  return <div className="container-fluid px-3 px-lg-4 py-4 min-w-0">
    <GoogleChatSpacesHub role={user.role as "TEACHER" | "STUDENT"} academicYear={academicYear} term={term}/>
  </div>;
}
