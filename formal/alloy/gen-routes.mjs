import { readdirSync, readFileSync, existsSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(process.argv[2] ?? ".");
const outFile = path.resolve(process.argv[3] ?? path.join(root, "formal/alloy/generated/routes.als"));
const METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];
const OWNERSHIP = [
  /requireGameAccessFor\([^;]*"write"/s,
  /withGameLock\(/,
  /withGameEditLock\(/,
  /eq\(games\.ownerId,/,
  /live\(ownerId\)/,
  /eq\(\w+\.(userId|ownerId), *(userId|ownerId|input\.userId|input\.ownerId)\)/,
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name === "route.ts") out.push(full);
  }
  return out;
}

const sources = new Map();
function source(file) {
  if (!sources.has(file)) sources.set(file, existsSync(file) ? readFileSync(file, "utf8") : "");
  return sources.get(file);
}

function resolveModule(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = path.join(root, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function imports(file) {
  const map = new Map();
  const text = source(file);
  for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)"/g)) {
    const target = resolveModule(file, m[2]);
    if (!target) continue;
    for (const part of m[1].split(",")) {
      const [orig, alias] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (orig) map.set((alias ?? orig).trim(), { file: target, name: orig.trim() });
    }
  }
  for (const m of text.matchAll(/export\s+\{([^}]*)\}\s+from\s+"([^"]+)"/g)) {
    const target = resolveModule(file, m[2]);
    if (!target) continue;
    for (const part of m[1].split(",")) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if (orig) map.set((alias ?? orig).trim(), { file: target, name: orig.trim() });
    }
  }
  return map;
}

function closeParen(text, from) {
  let depth = 0;
  for (let i = text.indexOf("(", from); i >= 0 && i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

function bodyOf(text, start) {
  const params = closeParen(text, start);
  const open = params < 0 ? -1 : text.indexOf("{\n", params);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

function definition(file, name) {
  const text = source(file);
  const fn = new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*[<(]`).exec(text);
  if (fn) return bodyOf(text, fn.index);
  const arrow = new RegExp(`(?:export\\s+)?const\\s+${name}\\s*=`).exec(text);
  if (arrow) {
    const end = text.indexOf("\n};", arrow.index);
    return text.slice(arrow.index, end < 0 ? undefined : end + 3);
  }
  const imported = imports(file).get(name);
  if (imported) return { redirect: imported };
  return null;
}

const memo = new Map();
function ownsCheck(file, name, depth = 0) {
  const key = `${file}#${name}`;
  if (memo.has(key)) return memo.get(key);
  memo.set(key, false);
  let def = definition(file, name);
  let where = file;
  for (let hops = 0; def && typeof def === "object" && hops < 4; hops++) {
    where = def.redirect.file;
    def = definition(where, def.redirect.name);
  }
  if (!def || typeof def !== "string") return false;
  let result = OWNERSHIP.some((re) => re.test(def));
  if (!result && depth < 6) {
    for (const call of new Set([...def.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]))) {
      if (call === name || ["if", "for", "while", "switch", "catch", "return", "function"].includes(call)) continue;
      if (ownsCheck(where, call, depth + 1)) {
        result = true;
        break;
      }
    }
  }
  memo.set(key, result);
  return result;
}

function urlOf(file) {
  const rel = path.relative(path.join(root, "app"), path.dirname(file)).split(path.sep);
  return "/" + rel.filter((s) => !/^\(.*\)$/.test(s)).join("/");
}

function samplePath(url) {
  return url
    .replace(/\[\.\.\.[^\]]+\]/g, "src/main.ts")
    .replace(/\[gameId\]/g, "00000000-0000-4000-8000-000000000001")
    .replace(/\[[^\]]+\]/g, "x1");
}

const csrf = await import(pathToFileURL(path.join(root, "lib/server/csrf.ts")).href);
const crossSite = { get: (name) => (name === "sec-fetch-site" ? "cross-site" : name === "origin" ? "https://evil.example" : null) };
const appUrl = "https://app.example";

const routes = walk(path.join(root, "app/api")).sort().map((file) => {
  const text = source(file);
  const url = urlOf(file);
  const methods = METHODS.filter((m) => new RegExp(`export\\s+(?:async\\s+function|const)\\s+${m}\\b`).test(text));
  const play = /\bhandlePlay\(|\bplayPreflight\b/.test(text);
  const signature = /\bvalidateEvent\(|\bverifyWebhook\(/.test(text);
  const user = /\brequireApiUser\(|\bownerId\(\)|\bauth\(\)/.test(text);
  const guard = play ? "PlayGuard" : signature ? "SignatureGuard" : user ? "OwnerGuard" : "NoGuard";
  let scoped = false;
  if (guard === "OwnerGuard") {
    scoped = OWNERSHIP.some((re) => re.test(text));
    if (!scoped) {
      for (const m of methods) {
        const handler = definition(file, m);
        const body = typeof handler === "string" ? handler : "";
        const calls = new Set([
          ...[...body.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(\s*(?:userId|user\.id)\b/g)].map((x) => x[1]),
          ...[...body.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(\s*\{[^}]*\b(?:ownerId|userId):\s*userId\b/g)].map((x) => x[1]),
        ]);
        scoped = [...calls].some((c) => ownsCheck(file, c));
        if (!scoped) break;
      }
    }
  }
  const prefix = url.startsWith("/api/v1/play/") ? "ApiPlay" : url.startsWith("/api/webhooks/") ? "ApiWebhooks" : url.startsWith("/api/health") ? "ApiHealth" : url.startsWith("/api/games/") ? "ApiGames" : "ApiOther";
  const sample = samplePath(url);
  const blocked = methods.filter((m) => csrf.blocksUnsafeCrossOrigin(m, sample, crossSite, appUrl));
  return { file: path.relative(root, file), url, methods, guard, scoped, prefix, blocked, cookieAuth: user, gamePath: url.includes("[gameId]") };
});

const id = (i) => `Route${String(i).padStart(2, "0")}`;
const set = (xs) => (xs.length ? xs.join(" + ") : "none");
const lines = [
  "module generated/routes",
  "open access",
  "",
  ...routes.map((_, i) => `one sig ${id(i)} extends Route {}`),
  "",
  "fact generatedRoutes {",
  `  Route = ${set(routes.map((_, i) => id(i)))}`,
  ...routes.flatMap((r, i) => [
    `  ${id(i)}.methods = ${set(r.methods)}`,
    `  ${id(i)}.prefix = ${r.prefix}`,
    `  ${id(i)}.guard = ${r.guard}`,
    `  ${r.cookieAuth ? "some" : "no"} ${id(i)}.cookieAuth`,
    `  ${r.scoped ? "some" : "no"} ${id(i)}.scoped`,
    `  ${r.gamePath ? "some" : "no"} ${id(i)}.gamePath`,
    `  ${id(i)}.blockedCrossSite = ${set(r.blocked)}`,
  ]),
  "}",
  "",
];
mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, lines.join("\n"));
writeFileSync(outFile.replace(/\.als$/, ".json"), JSON.stringify(routes, null, 2) + "\n");
console.log(`${routes.length} routes -> ${path.relative(root, outFile)}`);
for (const [i, r] of routes.entries()) console.log(`${id(i)} ${r.methods.join(",").padEnd(22)} ${r.guard.padEnd(14)} scoped=${r.scoped ? "y" : "n"} blocked=${r.blocked.join(",") || "-"} ${r.url}`);
