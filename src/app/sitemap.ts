import type { MetadataRoute } from "next";
import { learningArticles } from "@/data/learning-hub";

const siteUrl = "https://sagaportal.online";

export default function sitemap(): MetadataRoute.Sitemap {
  const publicPages = ["/", "/learn", "/about", "/contact", "/privacy", "/terms", "/updates"];
  return [
    ...publicPages.map(path => ({ url: siteUrl + path })),
    ...learningArticles.map(article => ({ url: siteUrl + "/learn/" + article.slug }))
  ];
}
