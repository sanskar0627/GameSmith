import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { appProjects, games, users } from "@/lib/db/schema";
import type { DataSafety, PrivacyPolicy } from "@/lib/ship/types";

/**
 * The hosted privacy policy and support page for a game's app
 * (/legal/<slug>). Public by design (both stores require a public URL); the
 * slug is random so it doesn't reveal the game id. Gone when the game or
 * its owner is deleted.
 */
export type PublicPolicy = {
  appName: string;
  privacy: PrivacyPolicy;
  dataSafety: DataSafety;
  contactEmail: string;
  website: string;
};

export async function policyBySlug(slug: string, database: Executor = db()): Promise<PublicPolicy | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(slug)) return null;
  const [row] = await database
    .select({ project: appProjects })
    .from(appProjects)
    .innerJoin(games, eq(games.id, appProjects.gameId))
    .innerJoin(users, eq(users.id, appProjects.ownerId))
    .where(and(eq(appProjects.privacySlug, slug), isNull(games.deletedAt), isNull(users.deletedAt)))
    .limit(1);
  if (!row) return null;
  const p = row.project;
  return {
    appName: p.appName,
    privacy: p.privacy,
    dataSafety: p.dataSafety,
    contactEmail: p.privacy.contactEmail || p.listing.contactEmail,
    website: p.listing.website,
  };
}

/** Policy sections as plain paragraphs, so the page and tests read the same text. */
export function policySections(policy: PublicPolicy): { title: string; body: string[] }[] {
  const { dataSafety: d, appName } = policy;
  const who = policy.privacy.publisher || `The developer of ${appName}`;
  const collects = d.collectsData || d.usesAds || d.usesAnalytics;
  const sections = [
    {
      title: "In short",
      body: collects
        ? [`${appName} collects only what is described below.`]
        : [`${appName} does not collect, store on any server, or share any personal information. It works offline and has no accounts, ads or analytics.`],
    },
    {
      title: "Information on your device",
      body: [
        d.localStorageOnly
          ? `The game may save your progress, best scores and settings on your own device. This data never leaves your device, and deleting the app deletes it.`
          : `The game does not save information on your device.`,
      ],
    },
    {
      title: "Network and permissions",
      body: [`${appName} does not need an internet connection to play and asks for no special permissions (no camera, microphone, location, contacts or files).`],
    },
  ];
  if (collects) {
    const items = [
      d.usesAnalytics && "anonymous usage statistics to improve the game",
      d.usesAds && "data used by the advertising provider to show ads",
      d.collectsData && "information you choose to provide",
    ].filter(Boolean);
    sections.push({ title: "What is collected", body: [`The app collects: ${items.join("; ")}.${d.sharesData ? " Some of it is shared with the service providers that process it." : " It is not shared with third parties."}`] });
  }
  sections.push(
    { title: "Children", body: [`${appName} does not knowingly collect personal information from anyone, including children under 13.`] },
    { title: "Changes", body: ["If this policy changes, the new version will be posted on this page with a new date."] },
    { title: "Contact", body: [`${who}. Questions about privacy or this app: ${policy.contactEmail}.`] },
  );
  return sections;
}
