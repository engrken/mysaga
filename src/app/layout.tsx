import "bootstrap/dist/css/bootstrap.min.css";
import "./globals.css";
import "./ui-refactor.css";
import "./public-pages.css";
import "./learning-hub.css";
import "./site-footer.css";
import "./student-mobile-ux.css";
import "./motion.css";
import type { Metadata, Viewport } from "next";
import SiteFooter from "@/components/SiteFooter";
import ThemeSync from "@/components/ThemeSync";
import { getAdSensePublisherId } from "@/lib/adsense";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover"
};

const adSensePublisherId = getAdSensePublisherId();

export const metadata: Metadata = {
  metadataBase: new URL("https://sagaportal.online"),
  title: "SAGA Portal | School Assessment, Grading & Analytics",
  description: "A practical grade portal for teachers to manage class records, assessment, attendance, and student grade access.",
  verification: {
    google: "ymDU-7edLsOV84bhi4Tiu48QybaO6OrIY_0C2_Mn0Yw"
  },
  other: adSensePublisherId
    ? { "google-adsense-account": "ca-pub-" + adSensePublisherId }
    : {},
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" }
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="saga-app-body">
        <ThemeSync />
        <div className="saga-app-content">{children}</div>
        <SiteFooter />
      </body>
    </html>
  );
}
