import type { MetadataRoute } from "next";
import { siteConfig } from "@/lib/site";
import { ROUTES } from "@/lib/links";

export default function sitemap(): MetadataRoute.Sitemap {
  return Object.values(ROUTES).map((path) => ({ url: path === "/" ? siteConfig.url : siteConfig.url + path }));
}
