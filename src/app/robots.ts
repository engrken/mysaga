import { headers } from "next/headers";
import type { MetadataRoute } from "next";

const siteUrl = "https://sagaportal.online";

export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host")?.split(":")[0]?.toLowerCase() ?? "";
  const isAppHost = host === "my.sagaportal.online" || host === "mysaga.vercel.app";

  if (isAppHost) {
    return {
      rules: {
        userAgent: "*",
        allow: ["/ads.txt"],
        disallow: ["/"]
      }
    };
  }

  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/ads.txt"],
      disallow: [
        "/api/",
        "/login",
        "/register",
        "/forgot-password",
        "/reset-password",
        "/confirm-email-change",
        "/dashboard",
        "/classes",
        "/manage",
        "/tenant-management",
        "/student",
        "/quick-check",
        "/support",
        "/demo",
        "/*/overview",
        "/*/classes",
        "/*/classes/",
        "/*/classes/*",
        "/*/profile",
        "/*/simulator",
        "/*/chats",
        "/*/announcements",
        "/*/submissions",
        "/*/my-submissions",
        "/*/academic-assistant",
        "/*/teacher-summary"
      ]
    },
    sitemap: siteUrl + "/sitemap.xml",
    host: siteUrl
  };
}
