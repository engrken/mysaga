import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import SchoolAnnouncementsBoard from "@/components/SchoolAnnouncementsBoard";

type Props = { params: Promise<{ schoolId: string }> };

export default async function SchoolAnnouncementsPage({ params }: Props) {
  const { schoolId } = await params;
  const school = await prisma.school.findFirst({
    where: { OR: [{ slug: schoolId }, { slugAliases: { has: schoolId } }] },
    select: { id: true, slug: true }
  });
  if (!school) redirect("/login");
  const user = await getSession();
  if (!user) redirect("/login?schoolId=" + encodeURIComponent(school.id));
  if (school.id !== user.schoolId) redirect("/" + encodeURIComponent(user.school.slug) + "/school-announcements");
  if (schoolId !== user.school.slug) redirect("/" + encodeURIComponent(user.school.slug) + "/school-announcements");
  if (user.role !== "TEACHER" && user.role !== "STUDENT") redirect("/" + encodeURIComponent(user.school.slug) + "/overview");
  return <div className="container-fluid px-3 px-lg-4 py-4 min-w-0">
    <SchoolAnnouncementsBoard role={user.role as "TEACHER" | "STUDENT"} isSchoolAdmin={user.isSchoolAdmin} isTenantManager={user.isTenantManager}/>
  </div>;
}
