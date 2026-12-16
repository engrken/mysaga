import type { Metadata } from "next";
import { SupportPageView } from "@/components/PortalGuides";

export const metadata: Metadata = {
  title: "Help & guides | SAGA Portal Support",
  description: "Current onboarding guides, account help, FAQs, and student, faculty, school administrator, and role-gated tenant manager guidance for SAGA Portal."
};

export default function SupportPage() {
  return <SupportPageView />;
}
