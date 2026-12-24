import "server-only";

import path from "node:path/posix";

import type { BuildFacts } from "@/lib/portals/rules";
import type { WebFile } from "@/lib/server/ship/native-project";

const TEXT_FILE = /\.(html?|m?js|css|json|txt|svg|webmanifest)$/i;
const MAX_TEXT_SCAN = 8 * 1024 * 1024;

const HARMLESS_HOSTS = new Set([
  "www.w3.org",
  "w3.org",
  "jcgt.org",
  "threejs.org",
  "github.com",
  "www.khronos.org",
  "khronos.org",
  "registry.khronos.org",
  "developer.mozilla.org",
  "mozilla.org",
  "schema.org",
  "example.com",
  "localhost",
  "127.0.0.1",
  "reactjs.org",
  "react.dev",
  "fb.me",
  "mrdoob.com",
  "bugs.webkit.org",
  "bugzilla.mozilla.org",
  "crbug.com",
  "goo.gl",
  "www.apache.org",
  "opensource.org",
]);

const AD_SIGNATURES: [RegExp, string][] = [
  [/googlesyndication\.com|adsbygoogle/i, "Google AdSense"],
  [/doubleclick\.net/i, "DoubleClick"],
  [/imasdk\.googleapis\.com/i, "Google IMA"],
  [/gamedistribution\.com/i, "GameDistribution"],
  [/gamemonetize\.com/i, "GameMonetize"],
  [/applovin/i, "AppLovin"],
  [/unityads|unity3d\.com\/ads/i, "Unity Ads"],
  [/adinplay\.com/i, "AdinPlay"],
  [/cpmstar\.com/i, "CPMStar"],
  [/game-cdn\.poki\.com|PokiSDK\./, "Poki SDK"],
  [/sdk\.crazygames\.com|CrazyGames\.SDK/, "CrazyGames SDK"],
];

const URL_PATTERN = /\bhttps?:\/\/([a-z0-9.-]+\.[a-z]{2,}|localhost|127\.0\.0\.1)(?::\d+)?/gi;
const LINK_PATTERNS = [
  /<a\b[^>]*\bhref\s*=\s*["'](https?:\/\/[^"']+)/gi,
  /window\.open\(\s*["'`](https?:\/\/[^"'`]+)/g,
  /location\.(?:href|assign|replace)\s*(?:=|\()\s*["'`](https?:\/\/[^"'`]+)/g,
  /\.href\s*=\s*["'`](https?:\/\/[^"'`]+)/g,
];

const ATTR_REF = /<(script|link|img|source|audio|video)\b[^>]*?\b(src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi;
const CSS_URL = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isRemote(ref: string) {
  return /^([a-z][a-z0-9+.-]*:)?\/\//i.test(ref) || /^(data|blob|about|javascript|mailto):/i.test(ref);
}

function cleanRef(ref: string) {
  return ref.split("#")[0]!.split("?")[0]!.trim();
}

export function htmlRefs(html: string): { refs: string[]; entry: string[] } {
  const refs: string[] = [];
  const entry: string[] = [];
  for (const m of html.matchAll(ATTR_REF)) {
    const tag = m[1]!.toLowerCase();
    const ref = cleanRef(m[3]!);
    if (!ref || isRemote(ref)) continue;
    if (tag === "link" && !/\brel\s*=\s*["']?(stylesheet|modulepreload|preload|icon|manifest)/i.test(m[0])) continue;
    refs.push(ref);
    if (tag === "script" || (tag === "link" && /\brel\s*=\s*["']?(stylesheet|modulepreload|preload)/i.test(m[0]))) entry.push(ref);
  }
  return { refs, entry };
}

function resolveRef(from: string, ref: string): string {
  if (ref.startsWith("/")) return ref.replace(/^\/+/, "");
  return path.normalize(path.join(path.dirname(from), ref)).replace(/^(\.\/)+/, "");
}

export function scanBuild(web: WebFile[]): BuildFacts {
  const byPath = new Map(web.map((f) => [f.path, f]));
  const lower = new Map(web.map((f) => [f.path.toLowerCase(), f.path]));
  const files = web.map((f) => ({ path: f.path, size: f.data.length }));
  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  const index = byPath.get("index.html");
  const html = index ? index.data.toString("utf8") : "";

  const absoluteRefs = new Set<string>();
  const missingRefs = new Set<string>();
  const caseMismatches = new Set<string>();
  const entryFiles = new Set<string>(index ? ["index.html"] : []);

  const checkRef = (from: string, raw: string, isEntry: boolean) => {
    if (raw.startsWith("/")) absoluteRefs.add(raw);
    const target = resolveRef(from, raw);
    if (!target || target.startsWith("..")) return;
    if (byPath.has(target)) {
      if (isEntry) entryFiles.add(target);
      return;
    }
    const match = lower.get(target.toLowerCase());
    if (match) caseMismatches.add(target);
    else missingRefs.add(target);
  };

  if (index) {
    const { refs, entry } = htmlRefs(html);
    const entrySet = new Set(entry);
    for (const ref of refs) checkRef("index.html", ref, entrySet.has(ref));
  }
  for (const f of web) {
    if (!/\.css$/i.test(f.path)) continue;
    for (const m of f.data.toString("utf8").matchAll(CSS_URL)) {
      const ref = cleanRef(m[1]!);
      if (ref && !isRemote(ref)) checkRef(f.path, ref, false);
    }
  }

  const externalHosts = new Set<string>();
  const externalLinks = new Set<string>();
  const adNetworks = new Set<string>();
  let usesKitPortal = false;
  let scanned = 0;
  for (const f of web) {
    if (!TEXT_FILE.test(f.path) || scanned > MAX_TEXT_SCAN) continue;
    scanned += f.data.length;
    const text = f.data.toString("utf8");
    if (text.includes("GameSmithPortal")) usesKitPortal = true;
    for (const m of text.matchAll(URL_PATTERN)) {
      const host = m[1]!.toLowerCase();
      if (!HARMLESS_HOSTS.has(host)) externalHosts.add(host);
    }
    for (const pattern of LINK_PATTERNS) {
      for (const m of text.matchAll(pattern)) {
        const host = hostOf(m[1]!);
        if (host && !HARMLESS_HOSTS.has(host)) externalLinks.add(host);
      }
    }
    for (const [pattern, name] of AD_SIGNATURES) if (pattern.test(text)) adNetworks.add(name);
  }

  const entryBytes = [...entryFiles].reduce((n, p) => n + (byPath.get(p)?.data.length ?? 0), 0);
  return {
    files,
    totalBytes,
    entryBytes,
    indexAtRoot: Boolean(index),
    hasViewport: /<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html),
    absoluteRefs: [...absoluteRefs],
    missingRefs: [...missingRefs],
    caseMismatches: [...caseMismatches],
    externalHosts: [...externalHosts].sort(),
    externalLinks: [...externalLinks].sort(),
    adNetworks: [...adNetworks].sort(),
    usesKitPortal,
  };
}
