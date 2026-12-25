import type { MetadataRoute } from "next";

import { listPublicGames, SHOWCASE_PLAY_IDS } from "@/lib/seo/indexing";
import { absoluteUrl } from "@/lib/seo/site-url";

export const dynamic = "force-dynamic";

const DEPLOYED_AT = new Date();

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/"), lastModified: DEPLOYED_AT, changeFrequency: "weekly", priority: 1 },
    { url: absoluteUrl("/architecture"), lastModified: DEPLOYED_AT, changeFrequency: "monthly", priority: 0.8 },
    ...SHOWCASE_PLAY_IDS.map((id) => ({
      url: absoluteUrl(`/play/${id}`),
      lastModified: DEPLOYED_AT,
      changeFrequency: "monthly" as const,
      priority: 0.5,
    })),
  ];
  const games = await listPublicGames();
  const gameEntries: MetadataRoute.Sitemap = games.map((game) => ({
    url: absoluteUrl(`/play/${game.id}`),
    lastModified: game.lastModified,
    changeFrequency: "weekly",
    priority: 0.6,
  }));
  return [...staticEntries, ...gameEntries];
}
