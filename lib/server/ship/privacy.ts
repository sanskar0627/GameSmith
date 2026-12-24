import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { appProjects, games, users } from "@/lib/db/schema";
import type { ServicesUsage } from "@/lib/services/usage";
import { dataItems, declaresCollection } from "@/lib/ship/data-use";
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

export function policySections(policy: PublicPolicy): { title: string; body: string[] }[] {
  const { dataSafety: d, appName } = policy;
  const who = policy.privacy.publisher || `The developer of ${appName}`;
  const collects = declaresCollection(d);
  const usage = d.collectsData || d.usesAnalytics ? (d.services ?? null) : null;
  const items = dataItems(usage);
  const online = items.length > 0;
  const sections = [
    {
      title: "In short",
      body: collects
        ? [
            online
              ? `${appName} collects a small amount of anonymous game data, described below, to run its features and understand how it is played. It has no accounts${d.usesAds ? "" : " and no ads"}, and the data is never sold or used to track you.`
              : `${appName} collects only what is described below.`,
          ]
        : [`${appName} does not collect, store on any server, or share any personal information. It works offline and has no accounts, ads or analytics.`],
    },
    {
      title: "Information on your device",
      body: [
        usage?.saves
          ? "The game saves your progress, best scores and settings on your device and backs your progress up to the game's server, so it isn't lost when the app is closed."
          : d.localStorageOnly
            ? `The game may save your progress, best scores and settings on your own device. This data never leaves your device, and deleting the app deletes it.`
            : `The game does not save information on your device.`,
      ],
    },
    {
      title: "Network and permissions",
      body: [
        online
          ? `${appName} uses the internet for ${featureList(usage!)}. It still plays offline and sends what is waiting when you are back online. It asks for no special permissions (no camera, microphone, location, contacts or files).`
          : `${appName} does not need an internet connection to play and asks for no special permissions (no camera, microphone, location, contacts or files).`,
      ],
    },
  ];
  if (online) {
    sections.push({ title: "What is collected", body: items.map((item) => `${item.label}${item.optional ? " (optional)" : ""}: ${item.why}`) });
    sections.push({
      title: "How it is used and kept",
      body: [
        `The data is used to run the game's features and to see how the game is played, for example where players get stuck. It is stored by GameSmith, the service ${appName} is built with, which processes it on the developer's behalf. It is sent over an encrypted connection (HTTPS).`,
        "It is not linked to your name, email, phone number or advertising ID, not used for advertising or tracking, and not sold. Your IP address is only used, in a hashed form, to limit abuse, and is not kept with your game data.",
        `To ask for your data to be deleted, email ${policy.contactEmail} from the address shown in the Contact section below.`,
      ],
    });
  }
  const extra = [
    !online && d.usesAnalytics && "anonymous usage statistics to improve the game",
    d.usesAds && "data used by the advertising provider to show ads",
    d.collectsData && !online && "information you choose to provide",
  ].filter(Boolean);
  if (extra.length) {
    sections.push({ title: online ? "Other data" : "What is collected", body: [`The app collects: ${extra.join("; ")}.${d.sharesData ? " Some of it is shared with the service providers that process it." : " It is not shared with third parties."}`] });
  } else if (online && d.sharesData) {
    sections.push({ title: "Sharing", body: ["Some of it is shared with the service providers that process it."] });
  }
  sections.push(
    { title: "Children", body: [`${appName} does not knowingly collect personal information from anyone, including children under 13.${usage?.names ? " Nicknames are optional and filtered, and players are never asked for a real name or email." : ""}`] },
    { title: "Changes", body: ["If this policy changes, the new version will be posted on this page with a new date."] },
    { title: "Contact", body: [`${who}. Questions about privacy or this app: ${policy.contactEmail}.`] },
  );
  return sections;
}

function featureList(usage: ServicesUsage): string {
  const parts = [
    usage.leaderboards && "leaderboards",
    usage.saves && "backing up your progress",
    usage.achievements && "achievements",
    usage.daily && "the daily challenge",
    "play statistics",
  ].filter((p): p is string => Boolean(p));
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
