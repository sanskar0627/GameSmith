import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { PORTAL_META, type PortalId, type PortalSettings } from "@/lib/portals/types";
import { setupSteps } from "@/lib/portals/steps";
import { injectServicesMeta, type ServicesMeta } from "@/lib/services/inject";
import { DISCORD_SERVICES_PREFIX } from "@/lib/services/origins";
import { archiveName, type ArchiveEntry } from "@/lib/server/sandbox/archive";
import type { WebFile } from "@/lib/server/ship/native-project";

import { BRIDGE_FILE, bridgeScript, type BridgeConfig } from "./bridge";

export const DISCORD_SDK_FILE = "discord-sdk.js";

export class PortalError extends Error {
  constructor(
    readonly status: 404 | 409 | 422 | 429 | 503,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "PortalError";
  }
}

export function vendorDir(): string {
  return process.env.PORTALS_VENDOR_DIR || path.join(process.cwd(), "lib/server/portals/vendor");
}

let discordSdkCache: Buffer | null = null;

async function discordSdk(): Promise<{ code: Buffer; licenses: Buffer }> {
  discordSdkCache ??= await readFile(path.join(vendorDir(), "discord-sdk.js"));
  const licenses = await readFile(path.join(vendorDir(), "discord-sdk.LICENSES.txt"));
  return { code: discordSdkCache, licenses };
}

const PORTAL_STYLE =
  "<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;overscroll-behavior:none;-webkit-user-select:none;-moz-user-select:none;-ms-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}</style>";
const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />';

export function injectHead(html: string, tags: string[]): string {
  const block = tags.join("\n    ");
  const charset = /<meta\b[^>]*charset[^>]*>/i.exec(html);
  if (charset && !/<script\b/i.test(html.slice(0, charset.index))) return `${html.slice(0, charset.index + charset[0].length)}\n    ${block}${html.slice(charset.index + charset[0].length)}`;
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) return `${html.slice(0, head.index + head[0].length)}\n    ${block}${html.slice(head.index + head[0].length)}`;
  const htmlTag = /<html\b[^>]*>/i.exec(html);
  if (htmlTag) return `${html.slice(0, htmlTag.index + htmlTag[0].length)}\n  <head>\n    ${block}\n  </head>${html.slice(htmlTag.index + htmlTag[0].length)}`;
  return `<head>\n    ${block}\n  </head>\n${html}`;
}

export function portalIndexHtml(html: string, portal: Exclude<PortalId, "itch">): string {
  const tags: string[] = [];
  if (!/<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html)) tags.push(VIEWPORT);
  const sdk = portal === "discord" ? DISCORD_SDK_FILE : PORTAL_META[portal].sdkScript;
  if (sdk) tags.push(`<script src="${sdk}"></script>`);
  tags.push(`<script src="${BRIDGE_FILE}"></script>`);
  tags.push(PORTAL_STYLE);
  return injectHead(html, tags);
}

export type PackageInput = {
  portal: PortalId;
  web: WebFile[];
  title: string;
  brandColor: string;
  settings: PortalSettings;
  services?: { api: string; game: string; key: string } | null;
};

export const SERVICES_PORTALS: ReadonlySet<PortalId> = new Set(["itch", "crazygames", "discord", "telegram"]);

export function portalServicesMeta(input: Pick<PackageInput, "portal" | "services">): ServicesMeta | null {
  if (!input.services || !SERVICES_PORTALS.has(input.portal)) return null;
  const api = input.portal === "discord" ? `${DISCORD_SERVICES_PREFIX}${new URL(input.services.api).pathname}` : input.services.api;
  return { ...input.services, api, platform: "web" };
}

export type PortalPackage = { filename: string; entries: ArchiveEntry[]; bytes: number; files: number };

function setupText(input: PackageInput): string {
  const meta = PORTAL_META[input.portal];
  const steps = setupSteps(input.portal, input.settings, input.services ? new URL(input.services.api).host : undefined).map((s, i) => `${i + 1}. ${s}`);
  return [`${input.title} for ${meta.name}`, "", ...steps, "", `Docs: ${meta.docsUrl}`, "", "Made with GameSmith.", ""].join("\n");
}

export async function portalPackage(input: PackageInput): Promise<PortalPackage> {
  if (!input.web.some((f) => f.path === "index.html")) throw new PortalError(422, "The published build has no index.html.");
  const now = new Date();
  const entry = (p: string, data: Buffer | string): ArchiveEntry => ({ path: p, dir: false, data: typeof data === "string" ? Buffer.from(data) : data, mtime: now });
  const reserved = new Set([BRIDGE_FILE, DISCORD_SDK_FILE]);
  let entries: ArchiveEntry[];
  const meta = portalServicesMeta(input);
  const withServices = (html: string) => (meta ? injectServicesMeta(html, meta) : html);
  if (input.portal === "itch") {
    entries = input.web.map((f) => (f.path === "index.html" && meta ? entry(f.path, withServices(f.data.toString("utf8"))) : entry(f.path, f.data)));
  } else {
    const portal = input.portal;
    const config: BridgeConfig = { portal, brandColor: input.brandColor };
    if (portal === "discord" && input.settings.discordClientId) config.discordClientId = input.settings.discordClientId;
    entries = input.web
      .filter((f) => !reserved.has(f.path))
      .map((f) => (f.path === "index.html" ? entry(f.path, withServices(portalIndexHtml(f.data.toString("utf8"), portal))) : entry(f.path, f.data)));
    entries.push(entry(BRIDGE_FILE, bridgeScript(config)));
    if (portal === "discord") {
      const sdk = await discordSdk();
      entries.push(entry(DISCORD_SDK_FILE, sdk.code), entry("THIRD_PARTY_LICENSES.txt", sdk.licenses));
    }
    if (portal === "discord" || portal === "telegram") entries.push(entry("SETUP.txt", setupText(input)));
  }
  const bytes = entries.reduce((n, e) => n + e.data.length, 0);
  return { filename: `${archiveName(input.title)}-${input.portal}.zip`, entries, bytes, files: entries.length };
}
