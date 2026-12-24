import type { ServicesUsage } from "@/lib/services/usage";

import type { DataSafety } from "./types";

export type DataPurpose = "App functionality" | "Analytics";

export type DataItem = {
  id: "device-id" | "interactions" | "gameplay" | "nickname";
  label: string;
  why: string;
  play: string;
  apple: string;
  purposes: DataPurpose[];
  optional: boolean;
};

function list(parts: (string | false)[]): string {
  const items = parts.filter((p): p is string => Boolean(p));
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function dataItems(usage: ServicesUsage | null | undefined): DataItem[] {
  if (!usage?.services) return [];
  const items: DataItem[] = [
    {
      id: "device-id",
      label: "A random player ID",
      why: "Made by the game on first launch so scores, saves and stats stay with this player. It is not the device's advertising ID and is not tied to a name, email or phone number.",
      play: "Device or other IDs",
      apple: "Identifiers: Device ID",
      purposes: ["App functionality", "Analytics"],
      optional: false,
    },
    {
      id: "interactions",
      label: usage.analytics ? "Play sessions and level progress" : "Play sessions",
      why: usage.analytics
        ? "When a session starts and how long it lasts, which levels are started, finished or failed, and moments the game counts. Used to see how the game is played."
        : "When a session starts and how long it lasts. Used to count players and see how long they play.",
      play: "App activity: App interactions",
      apple: "Usage Data: Product Interaction",
      purposes: ["Analytics"],
      optional: false,
    },
  ];
  if (usage.leaderboards || usage.saves || usage.achievements) {
    items.push({
      id: "gameplay",
      label: capitalize(list([usage.leaderboards && "scores", usage.saves && "saved progress", usage.achievements && "achievements"])),
      why: `Kept on the server so ${list([usage.leaderboards && "leaderboards work", usage.saves && "progress isn't lost", usage.achievements && "achievements stay unlocked"])}.`,
      play: "App activity: Other actions (gameplay)",
      apple: "User Content: Gameplay Content",
      purposes: ["App functionality"],
      optional: false,
    });
  }
  if (usage.names) {
    items.push({
      id: "nickname",
      label: "A nickname",
      why: "Only if the player picks one for the leaderboard. Otherwise they show as Player and four digits. Names are filtered for bad words.",
      play: "Personal info: Name",
      apple: "Identifiers: User ID (screen name)",
      purposes: ["App functionality"],
      optional: true,
    });
  }
  return items;
}

export function derivedDataSafety(usage: ServicesUsage | null | undefined, current?: DataSafety): DataSafety {
  const uses = Boolean(usage?.services);
  return {
    collectsData: uses || Boolean(current?.collectsData),
    sharesData: Boolean(current?.sharesData),
    localStorageOnly: !usage?.saves,
    usesAds: Boolean(current?.usesAds),
    usesAnalytics: uses || Boolean(current?.usesAnalytics),
    services: usage ?? null,
  };
}

export type DataSafetyWarning = { field: keyof DataSafety; message: string };

export function dataSafetyWarnings(safety: DataSafety, usage: ServicesUsage | null | undefined): DataSafetyWarning[] {
  if (!usage?.services) return [];
  const out: DataSafetyWarning[] = [];
  if (!safety.collectsData) out.push({ field: "collectsData", message: "Your game sends a random player ID and play data to GameSmith services. Both stores count that as collected data." });
  if (!safety.usesAnalytics) out.push({ field: "usesAnalytics", message: "Your game sends play sessions to GameSmith, which the stores treat as analytics." });
  if (usage.saves && safety.localStorageOnly) out.push({ field: "localStorageOnly", message: "Your game backs up progress to GameSmith, so it isn't kept on the device only." });
  return out;
}

export function declaresCollection(safety: DataSafety): boolean {
  return safety.collectsData || safety.usesAds || safety.usesAnalytics;
}
