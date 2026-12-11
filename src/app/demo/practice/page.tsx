import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Demo | SAGA Portal",
  description: "Continue to the standard SAGA Portal demonstration.",
  robots: { index: false, follow: false }
};

export default function LegacyPracticeDemoRedirect(): never {
  redirect("/demo");
}
