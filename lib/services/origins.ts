export const MAX_ALLOWED_ORIGINS = 20;
const MAX_ORIGIN_CHARS = 200;

export const DISCORD_SERVICES_PREFIX = "/gamesmith";

export const VETTED_ORIGIN_PATTERNS = ["https://*.itch.zone", "https://*.crazygames.com"] as const;

const VETTED = new Set<string>(VETTED_ORIGIN_PATTERNS);
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export type OriginCheck = { ok: true; origin: string } | { ok: false; error: string };

export function normalizeAllowedOrigin(raw: string): OriginCheck {
  const value = raw.trim().toLowerCase().replace(/\/+$/, "");
  if (!value) return { ok: false, error: "Enter a site address, like https://games.example.com." };
  if (value.length > MAX_ORIGIN_CHARS) return { ok: false, error: "That address is too long." };
  if (VETTED.has(value)) return { ok: true, origin: value };
  if (value.includes("*")) return { ok: false, error: "Wildcards only work through the portal presets. Add each exact address instead." };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: "That isn't a web address. Use the form https://games.example.com." };
  }
  if (url.protocol !== "https:") return { ok: false, error: "Use an https:// address. Browsers block game data on plain http." };
  if (url.username || url.password) return { ok: false, error: "Leave out user names and passwords." };
  if (url.pathname !== "/" || url.search || url.hash || value !== url.origin) return { ok: false, error: "Use just the site address, with no path, like https://games.example.com." };
  const host = url.hostname;
  if (host === "localhost" || host.endsWith(".localhost") || IPV4.test(host) || host.startsWith("[")) return { ok: false, error: "Use a public site name, not localhost or an IP address." };
  const labels = host.split(".");
  if (labels.length < 2 || labels.some((l) => !LABEL.test(l)) || /^\d+$/.test(labels[labels.length - 1]!)) return { ok: false, error: "That site name doesn't look right." };
  return { ok: true, origin: url.origin };
}

export function normalizeAllowedOrigins(list: readonly string[]): { ok: true; origins: string[] } | { ok: false; error: string; index: number } {
  const out: string[] = [];
  for (const [index, raw] of list.entries()) {
    const check = normalizeAllowedOrigin(raw);
    if (!check.ok) return { ok: false, error: check.error, index };
    if (!out.includes(check.origin)) out.push(check.origin);
  }
  if (out.length > MAX_ALLOWED_ORIGINS) return { ok: false, error: `Up to ${MAX_ALLOWED_ORIGINS} sites per game.`, index: MAX_ALLOWED_ORIGINS };
  return { ok: true, origins: out };
}

function matchesPattern(origin: string, pattern: string): boolean {
  const domain = pattern.slice("https://*.".length);
  if (!origin.startsWith("https://")) return false;
  const host = origin.slice("https://".length);
  if (host.includes(":") || host.includes("/") || !host.endsWith(`.${domain}`)) return false;
  const sub = host.slice(0, -(domain.length + 1));
  return sub.length > 0 && sub.split(".").every((l) => LABEL.test(l));
}

export function originAllowed(origin: string, entries: readonly string[]): boolean {
  const value = origin.trim().toLowerCase();
  for (const entry of entries) {
    if (VETTED.has(entry) ? matchesPattern(value, entry) : entry === value) return true;
  }
  return false;
}

export function discordActivityOrigin(clientId: string): string | null {
  return /^\d{17,20}$/.test(clientId) ? `https://${clientId}.discordsays.com` : null;
}

export type OriginPresetId = "itch" | "crazygames" | "discord" | "telegram" | "poki" | "youtube" | "pwa";

export type OriginPreset = {
  id: OriginPresetId;
  label: string;
  origins: string[];
  kind: "preset" | "own-host" | "blocked";
  note: string;
};

export function originPresets(settings: { discordClientId?: string }): OriginPreset[] {
  const discord = discordActivityOrigin(settings.discordClientId ?? "");
  return [
    { id: "itch", label: "itch.io", origins: ["https://*.itch.zone"], kind: "preset", note: "itch.io plays HTML games from its itch.zone servers." },
    { id: "crazygames", label: "CrazyGames", origins: ["https://*.crazygames.com"], kind: "preset", note: "CrazyGames runs games on crazygames.com addresses, on the site and in its apps." },
    {
      id: "discord",
      label: "Discord Activities",
      origins: discord ? [discord] : [],
      kind: "preset",
      note: discord
        ? `Your activity runs at ${discord}. Also add the URL mapping ${DISCORD_SERVICES_PREFIX} in the Discord Developer Portal (see the setup steps).`
        : "Save your Discord Application ID first. The activity runs at <id>.discordsays.com.",
    },
    { id: "telegram", label: "Telegram Mini App", origins: [], kind: "own-host", note: "The Mini App runs on the host you upload it to. Add that address below." },
    { id: "pwa", label: "Your own site (PWA zip)", origins: [], kind: "own-host", note: "Add the https:// address where you host the files." },
    { id: "poki", label: "Poki", origins: [], kind: "blocked", note: "Poki blocks outside requests, so scores and saves stay on the player's device there." },
    { id: "youtube", label: "YouTube Playables", origins: [], kind: "blocked", note: "Playables can't call outside servers, so scores and saves stay on the player's device there." },
  ];
}
