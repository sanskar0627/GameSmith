import { formatBytes } from "@/lib/format";

import type { PortalCheck, PortalCheckStatus, PortalId, PortalSettings } from "./types";

const MB = 1_000_000;
const MIB = 1_048_576;

export const PORTAL_LIMITS = {
  itch: { maxFiles: 1000, maxTotal: 500 * MB, maxFile: 200 * MB, maxPath: 240 },
  poki: { initial: 8 * MB },
  crazygames: { maxFiles: 1500, maxTotal: 250 * MB, maxInitial: 50 * MB, mobileInitial: 20 * MB },
  youtube: { maxFiles: 8000, maxTotal: 250 * MIB, maxFile: 30 * MIB, maxInitial: 30 * MIB, softInitial: 15 * MIB },
} as const;

export type BuildFacts = {
  files: { path: string; size: number }[];
  totalBytes: number;
  entryBytes: number;
  indexAtRoot: boolean;
  hasViewport: boolean;
  absoluteRefs: string[];
  missingRefs: string[];
  caseMismatches: string[];
  externalHosts: string[];
  externalLinks: string[];
  adNetworks: string[];
  usesKitPortal: boolean;
};

export type MobileStatus = "passed" | "failed" | "untested";

export type PortalContext = {
  published: { version: number } | null;
  facts: BuildFacts | null;
  mobile: MobileStatus;
  settings: PortalSettings;
  itchConnected: boolean;
  itchUploadAvailable: boolean;
};

export const ITCH_TARGET = /^[a-z0-9][a-z0-9_-]{0,63}\/[a-z0-9][a-z0-9_-]{0,127}$/;
export const ITCH_CHANNEL = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const DISCORD_CLIENT_ID = /^\d{17,20}$/;
export const TELEGRAM_BOT = /^[A-Za-z][A-Za-z0-9_]{3,30}[Bb][Oo][Tt]$/;
export const PORTABLE_NAME = /^[A-Za-z0-9_.-]+$/;

export function limitLabel(bytes: number): string {
  if (bytes % MIB === 0) return `${bytes / MIB} MiB`;
  if (bytes % MB === 0) return `${bytes / MB} MB`;
  return formatBytes(bytes);
}

const check = (id: string, label: string, status: PortalCheckStatus, detail?: string): PortalCheck => (detail ? { id, label, status, detail } : { id, label, status });
const pass = (ok: boolean, failAs: PortalCheckStatus = "fail"): PortalCheckStatus => (ok ? "pass" : failAs);
const list = (items: string[], max = 3) => items.slice(0, max).join(", ") + (items.length > max ? ` and ${items.length - max} more` : "");

function largest(facts: BuildFacts) {
  return facts.files.reduce((max, f) => (f.size > max.size ? f : max), { path: "", size: 0 });
}

function initialCheck(id: string, label: string, facts: BuildFacts, limit: number, overStatus: PortalCheckStatus): PortalCheck {
  if (facts.totalBytes <= limit) return check(id, label, "pass", `Whole game is ${formatBytes(facts.totalBytes)}.`);
  if (facts.entryBytes > limit) return check(id, label, overStatus, `The page and its scripts alone are ${formatBytes(facts.entryBytes)}. Keep them under ${limitLabel(limit)}.`);
  return check(id, label, "warn", `The whole game is ${formatBytes(facts.totalBytes)}. Only files loaded before play counts, so load big assets after the first screen.`);
}

function mobileCheck(mobile: MobileStatus, required: boolean): PortalCheck {
  if (mobile === "passed") return check("mobile", "Works on phones", "pass", "The mobile playtest passed.");
  if (mobile === "failed")
    return check("mobile", "Works on phones", required ? "fail" : "warn", "The mobile playtest found problems. Ask Smith to add touch controls and fix them.");
  return check("mobile", "Works on phones", "warn", "Run the mobile playtest in Build and test, or play it on your phone.");
}

function commonChecks(facts: BuildFacts, relativeRequired: boolean): PortalCheck[] {
  const out: PortalCheck[] = [];
  out.push(check("index", "index.html at the top of the zip", pass(facts.indexAtRoot)));
  if (facts.absoluteRefs.length)
    out.push(check("relative", "Files use relative paths", relativeRequired ? "fail" : "warn", `Starts with "/": ${list(facts.absoluteRefs)}. Republish so the build uses ./ paths.`));
  else out.push(check("relative", "Files use relative paths", "pass"));
  if (facts.missingRefs.length || facts.caseMismatches.length) {
    const problems = [...facts.caseMismatches.map((p) => `${p} (letter case)`), ...facts.missingRefs];
    out.push(check("refs", "Every file the page asks for exists", "fail", `Missing: ${list(problems)}. Portal servers care about upper and lower case.`));
  } else out.push(check("refs", "Every file the page asks for exists", "pass"));
  if (!facts.hasViewport) out.push(check("viewport", "Mobile viewport tag", "warn", "GameSmith adds one to the package."));
  return out;
}

function externalCheck(facts: BuildFacts, status: PortalCheckStatus, why: string): PortalCheck {
  if (!facts.externalHosts.length) return check("network", "No requests to other websites", "pass");
  return check("network", "No requests to other websites", status, `${why} Found: ${list(facts.externalHosts)}.`);
}

function linksCheck(facts: BuildFacts, status: PortalCheckStatus): PortalCheck {
  if (!facts.externalLinks.length) return check("links", "No links out of the game", "pass");
  return check("links", "No links out of the game", status, `Links to ${list(facts.externalLinks)}. Ask Smith to remove them.`);
}

function adsCheck(facts: BuildFacts, portalName: string): PortalCheck {
  if (!facts.adNetworks.length) return check("ads", `No ads except ${portalName}'s`, "pass");
  return check("ads", `No ads except ${portalName}'s`, "fail", `Other ad code found: ${list(facts.adNetworks)}.`);
}

function sdkWiringCheck(facts: BuildFacts): PortalCheck {
  if (facts.usesKitPortal) return check("sdk", "Loading, gameplay and ad breaks wired to the game", "pass", "The game's flow reports start, pause, game over and restart.");
  return check(
    "sdk",
    "Loading, gameplay and ad breaks wired to the game",
    "warn",
    "The package reports loading and gameplay from the first input. Ask Smith to \"use the kit's portal hooks\" so pauses, game over and ad breaks are exact.",
  );
}

function itchChecks(ctx: PortalContext, facts: BuildFacts): PortalCheck[] {
  const lim = PORTAL_LIMITS.itch;
  const big = largest(facts);
  const longest = facts.files.reduce((a, f) => (f.path.length > a.length ? f.path : a), "");
  const out = [
    ...commonChecks(facts, true),
    check("files", `At most ${lim.maxFiles} files`, pass(facts.files.length <= lim.maxFiles), `${facts.files.length} files.`),
    check("size", `Under ${limitLabel(lim.maxTotal)} unzipped`, pass(facts.totalBytes <= lim.maxTotal), `${formatBytes(facts.totalBytes)}.`),
    check("file-size", `Each file under ${limitLabel(lim.maxFile)}`, pass(big.size <= lim.maxFile), big.path ? `Largest: ${big.path}, ${formatBytes(big.size)}.` : undefined),
    check("paths", `Paths under ${lim.maxPath} characters`, pass(longest.length <= lim.maxPath)),
    mobileCheck(ctx.mobile, false),
  ];
  if (!ctx.itchUploadAvailable) out.push(check("upload", "Direct upload", "manual", "Direct upload isn't set up on this server. Upload the zip on your itch.io game page."));
  else if (!ctx.itchConnected) out.push(check("upload", "itch.io account connected", "warn", "Connect your itch.io API key to upload from here, or upload the zip yourself."));
  else if (!ctx.settings.itchTarget || !ITCH_TARGET.test(ctx.settings.itchTarget))
    out.push(check("upload", "Game page chosen", "warn", "Pick which of your itch.io games gets this build."));
  else out.push(check("upload", "Ready to upload", "pass", `${ctx.settings.itchTarget}:${ctx.settings.itchChannel || "html5"}`));
  out.push(check("embed", "Kind of project: HTML, then set the embed options", "manual", "First upload only: mark the file \"This file will be played in the browser\"."));
  return out;
}

function pokiChecks(ctx: PortalContext, facts: BuildFacts): PortalCheck[] {
  return [
    ...commonChecks(facts, true),
    initialCheck("initial", `First download under ${limitLabel(PORTAL_LIMITS.poki.initial)}`, facts, PORTAL_LIMITS.poki.initial, "warn"),
    externalCheck(facts, "fail", "Poki blocks outside requests (fonts, CDNs, analytics)."),
    linksCheck(facts, "fail"),
    adsCheck(facts, "Poki"),
    sdkWiringCheck(facts),
    mobileCheck(ctx.mobile, true),
    check("thumbs", "Static and animated thumbnails", "manual", "Poki asks for both when you submit."),
    check("inspector", "Tested in the Poki Inspector", "manual", "Upload the zip in Poki for Developers and play it in the Inspector before asking for review."),
  ];
}

function crazyChecks(ctx: PortalContext, facts: BuildFacts): PortalCheck[] {
  const lim = PORTAL_LIMITS.crazygames;
  return [
    ...commonChecks(facts, true),
    check("files", `At most ${lim.maxFiles} files`, pass(facts.files.length <= lim.maxFiles), `${facts.files.length} files.`),
    check("size", `Under ${limitLabel(lim.maxTotal)} in total`, pass(facts.totalBytes <= lim.maxTotal), `${formatBytes(facts.totalBytes)}.`),
    initialCheck("initial", `First download under ${limitLabel(lim.maxInitial)}`, facts, lim.maxInitial, "fail"),
    initialCheck("initial-mobile", `Under ${limitLabel(lim.mobileInitial)} for the mobile homepage`, facts, lim.mobileInitial, "warn"),
    externalCheck(facts, "warn", "Outside files must still reach gameplay within 20 seconds."),
    linksCheck(facts, "warn"),
    adsCheck(facts, "CrazyGames"),
    sdkWiringCheck(facts),
    mobileCheck(ctx.mobile, false),
    check("qa", "Previewed in the CrazyGames QA tool", "manual", "Upload the zip on the developer portal and play the preview."),
  ];
}

function youtubeChecks(ctx: PortalContext, facts: BuildFacts): PortalCheck[] {
  const lim = PORTAL_LIMITS.youtube;
  const big = largest(facts);
  const badNames = facts.files.map((f) => f.path).filter((p) => p.split("/").some((part) => !PORTABLE_NAME.test(part)));
  const initial = initialCheck("initial", `Loads under ${limitLabel(lim.maxInitial)} before it's ready`, facts, lim.maxInitial, "fail");
  return [
    ...commonChecks(facts, true),
    check("files", `At most ${lim.maxFiles} files`, pass(facts.files.length <= lim.maxFiles), `${facts.files.length} files.`),
    check("size", `Under ${limitLabel(lim.maxTotal)} in total`, pass(facts.totalBytes <= lim.maxTotal), `${formatBytes(facts.totalBytes)}.`),
    check("file-size", `Each file under ${limitLabel(lim.maxFile)}`, pass(big.size <= lim.maxFile), big.path ? `Largest: ${big.path}, ${formatBytes(big.size)}.` : undefined),
    initial,
    check("names", "File names use only letters, digits, _ - and .", pass(badNames.length === 0), badNames.length ? list(badNames) : undefined),
    externalCheck(facts, "fail", "Playables must not make any outside calls."),
    linksCheck(facts, "fail"),
    adsCheck(facts, "YouTube"),
    check("lifecycle", "Pause, resume and sound follow YouTube", "pass", "The package stops audio on pause and respects YouTube's mute."),
    check("saves", "Progress saved with YouTube cloud saves", "manual", "Only needed if the game keeps progress between sessions."),
    check("access", "Playables developer access", "manual", "Submission happens in YouTube's Playables portal, which needs access from Google."),
  ];
}

function discordChecks(ctx: PortalContext, facts: BuildFacts): PortalCheck[] {
  const id = ctx.settings.discordClientId ?? "";
  return [
    ...commonChecks(facts, false),
    check(
      "client-id",
      "Discord application ID",
      DISCORD_CLIENT_ID.test(id) ? "pass" : "fail",
      DISCORD_CLIENT_ID.test(id) ? id : "Paste the Application ID from the Discord Developer Portal (General Information).",
    ),
    externalCheck(facts, "fail", "Discord's sandbox blocks requests to other sites unless you add a URL mapping."),
    linksCheck(facts, "warn"),
    check("hosting", "Hosted on HTTPS and mapped to / in URL Mappings", "manual"),
  ];
}

function telegramChecks(ctx: PortalContext, facts: BuildFacts): PortalCheck[] {
  const bot = ctx.settings.telegramBot ?? "";
  return [
    ...commonChecks(facts, false),
    check("bot", "Telegram bot username", TELEGRAM_BOT.test(bot) ? "pass" : "warn", TELEGRAM_BOT.test(bot) ? `@${bot}` : "Optional. Fills in your bot's name in the setup steps."),
    mobileCheck(ctx.mobile, false),
    linksCheck(facts, "warn"),
    check("hosting", "Hosted on HTTPS", "manual", "Telegram opens Mini Apps only from https:// links."),
  ];
}

export function evaluatePortal(portal: PortalId, ctx: PortalContext): PortalCheck[] {
  if (!ctx.published || !ctx.facts) return [check("published", "Published web build", "fail", "Publish the game first. Every package is made from the published build.")];
  const head = check("published", "Published web build", "pass", `Version ${ctx.published.version}.`);
  const facts = ctx.facts;
  switch (portal) {
    case "itch":
      return [head, ...itchChecks(ctx, facts)];
    case "poki":
      return [head, ...pokiChecks(ctx, facts)];
    case "crazygames":
      return [head, ...crazyChecks(ctx, facts)];
    case "youtube":
      return [head, ...youtubeChecks(ctx, facts)];
    case "discord":
      return [head, ...discordChecks(ctx, facts)];
    case "telegram":
      return [head, ...telegramChecks(ctx, facts)];
  }
}

export function blockingChecks(checks: PortalCheck[]): PortalCheck[] {
  return checks.filter((c) => c.status === "fail");
}

export const PACKAGE_BLOCKERS = new Set(["published", "index", "files", "size", "file-size", "paths", "names", "client-id"]);

export function packageBlockers(checks: PortalCheck[]): PortalCheck[] {
  return checks.filter((c) => c.status === "fail" && PACKAGE_BLOCKERS.has(c.id));
}
