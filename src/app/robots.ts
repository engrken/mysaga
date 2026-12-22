import { headers } from "next/headers";
import type { MetadataRoute } from "next";

const siteUrl = "https://sagaportal.online";
const privateRoutes = [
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
];

export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host")?.split(":")[0]?.toLowerCase() ?? "";
  const isAppHost = host === "my.sagaportal.online" || host === "mysaga.vercel.app";

  if (isAppHost) {
    return {
      rules: [
        { userAgent: "Googlebot", allow: ["/ads.txt"], disallow: ["/"] },
        { userAgent: "Mediapartners-Google", allow: ["/ads.txt"], disallow: ["/"] },
        { userAgent: "*", allow: ["/ads.txt"], disallow: ["/"] }
      ]
    };
  }

  return {
    rules: [
      {
        userAgent: "Googlebot",
        allow: ["/", "/learn", "/guides", "/ads.txt"],
        disallow: privateRoutes
      },
      {
        userAgent: "Mediapartners-Google",
        allow: ["/learn", "/ads.txt"],
        disallow: privateRoutes
      },
      {
        userAgent: "*",
        allow: ["/", "/learn", "/guides", "/ads.txt"],
        disallow: privateRoutes
      }
    ],
    sitemap: siteUrl + "/sitemap.xml",
    host: siteUrl
  };
}
