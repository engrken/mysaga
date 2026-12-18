import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import GoogleChatSpacesHub from "@/components/GoogleChatSpacesHub";

type Props = { params: Promise<{ schoolId: string }> };

export default async function GoogleChatPage({ params }: Props) {
  const { schoolId } = await params;
  const user = await getSession();
  if (!user) redirect("/login");
  if (user.role !== "TEACHER" && user.role !== "STUDENT") redirect("/" + encodeURIComponent(user.school.slug) + "/overview");
  if (schoolId !== user.school.slug) redirect("/" + encodeURIComponent(user.school.slug) + "/google-chat");
  const academicYear = "2026-2027";
  const term = "1st Semester";
  return <div className="container-fluid px-3 px-lg-4 py-4 min-w-0">
    <GoogleChatSpacesHub role={user.role as "TEACHER" | "STUDENT"} userId={user.id} academicYear={academicYear} term={term}/>
  </div>;
}
