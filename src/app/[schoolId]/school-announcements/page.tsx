import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import SchoolAnnouncementsBoard from "@/components/SchoolAnnouncementsBoard";

type Props = { params: Promise<{ schoolId: string }> };

export default async function SchoolAnnouncementsPage({ params }: Props) {
  const { schoolId } = await params;
  const user = await getSession();
  if (!user) redirect("/login?schoolId=");
  if (schoolId !== user.school.slug) redirect("/" + encodeURIComponent(user.school.slug) + "/school-announcements");
  return <div className="container-fluid px-3 px-lg-4 py-4 min-w-0">
    <SchoolAnnouncementsBoard role={user.role as "TEACHER" | "STUDENT"} isSchoolAdmin={user.isSchoolAdmin} isTenantManager={user.isTenantManager}/>
  </div>;
}
