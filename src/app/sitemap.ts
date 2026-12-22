import type { MetadataRoute } from "next";
import { learningArticles, learningEditorialAttribution } from "@/data/learning-hub";

const siteUrl = "https://sagaportal.online";
const contentUpdatedAt = new Date(learningEditorialAttribution.updatedISO + "T00:00:00.000Z");

export default function sitemap(): MetadataRoute.Sitemap {
  const publicPages = ["/", "/learn", "/about", "/contact", "/privacy", "/terms", "/updates"];
  return [
    ...publicPages.map(path => ({ url: siteUrl + path, lastModified: contentUpdatedAt })),
    ...learningArticles.map(article => ({
      url: siteUrl + "/learn/" + article.slug,
      lastModified: contentUpdatedAt
    }))
  ];
}
