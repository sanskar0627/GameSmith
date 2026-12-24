#!/usr/bin/env node
// Downloads the CC0 packs listed in sources.json into a work folder (outside
// the repo), extracts each into its own empty folder and checks its license.
//
//   node scripts/assets/fetch.mjs [--work /tmp/gs-assets] [--only id,id]
//
// Writes <work>/fetched.json: per pack the source URL, sha256 of the archive,
// the license file found and the CC0 evidence. A pack whose license is not
// CC0 / public domain is refused (exit 1), never silently included.
//
// Downloads go through curl so the usual HTTPS_PROXY settings apply.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const WORK = path.resolve(opt("work", process.env.ASSETS_WORK ?? "/tmp/gs-assets"));
const ONLY = opt("only", "")?.split(",").filter(Boolean);
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const { packs } = JSON.parse(readFileSync(path.join(here, "sources.json"), "utf8"));

function curl(url, out, extra = []) {
  const argv = ["-sSfL", "--retry", "3", "-A", UA, ...extra, url];
  if (out) argv.unshift("-o", out);
  return execFileSync("curl", argv, { encoding: out ? undefined : "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/** Kenney's download button: page -> /download-link/<hex id> -> signed URL. */
function kenneyUrl(slug) {
  const page = `https://kenney.nl/assets/${slug}`;
  const jar = path.join(WORK, ".kenney-cookies");
  const html = curl(page, null, ["-c", jar, "-b", jar]);
  if (!/creativecommons\.org\/publicdomain\/zero/.test(html)) throw new Error(`${slug}: page does not show the CC0 license`);
  const id = html.match(/data-download-id='([0-9a-f]+)'/)?.[1];
  if (!id) throw new Error(`${slug}: no download id on ${page}`);
  const json = JSON.parse(curl(`https://kenney.nl/download-link/${id}`, null, ["-c", jar, "-b", jar, "-H", `Referer: ${page}`]));
  if (!json.url) throw new Error(`${slug}: no signed download URL`);
  return { page, url: json.url };
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
  return out;
}

const CC0 = /(creative\s*commons\s*zero|CC0|public\s*domain|publicdomain\/zero)/i;

function licenseOf(dir) {
  const files = walk(dir).filter((f) => /licen[cs]e|readme/i.test(path.basename(f)) && /\.(txt|md)$/i.test(f));
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    const m = text.match(CC0);
    if (m) {
      const line = text.split(/\r?\n/).find((l) => CC0.test(l))?.trim() ?? m[0];
      return { file: path.relative(dir, f), evidence: line.slice(0, 200) };
    }
  }
  return { file: files[0] ? path.relative(dir, files[0]) : null, evidence: null };
}

mkdirSync(WORK, { recursive: true });
const resultPath = path.join(WORK, "fetched.json");
const results = existsSync(resultPath) ? JSON.parse(readFileSync(resultPath, "utf8")) : {};
let failed = 0;

for (const pack of packs) {
  if (ONLY?.length && !ONLY.includes(pack.id)) continue;
  const zip = path.join(WORK, "zips", `${pack.id}.zip`);
  const dir = path.join(WORK, "src", pack.id);
  try {
    let page = pack.page;
    let url = pack.url;
    if (!existsSync(zip)) {
      mkdirSync(path.dirname(zip), { recursive: true });
      if (pack.kind === "kenney") ({ page, url } = kenneyUrl(pack.slug));
      process.stdout.write(`${pack.id}: downloading\n`);
      curl(url, zip);
    } else if (pack.kind === "kenney") {
      page = `https://kenney.nl/assets/${pack.slug}`;
      url = page;
    }
    const sha256 = createHash("sha256").update(readFileSync(zip)).digest("hex");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    execFileSync("unzip", ["-q", "-o", zip, "-d", dir]);
    let license = licenseOf(dir);
    // OpenGameArt lists the license on the page; Quaternius' older zips ship none.
    if (!license.evidence && pack.page?.includes("opengameart.org")) {
      const html = curl(pack.page);
      if (/creativecommons\.org\/publicdomain\/zero|license-icon[^>]*cc0|>\s*CC0\s*</i.test(html)) {
        license = { file: null, evidence: `CC0 per ${pack.page} (License(s): CC0)` };
      }
    }
    if (!license.evidence) throw new Error(`no CC0 / public domain statement found (license file: ${license.file ?? "none"})`);
    results[pack.id] = {
      name: pack.name,
      author: pack.author,
      page: pack.kind === "kenney" ? `https://kenney.nl/assets/${pack.slug}` : page,
      download: pack.kind === "kenney" ? `https://kenney.nl/assets/${pack.slug} (Download button)` : url,
      sha256,
      bytes: statSync(zip).size,
      license: "CC0-1.0",
      licenseFile: license.file,
      licenseEvidence: license.evidence,
      fetchedAt: new Date().toISOString().slice(0, 10),
    };
    process.stdout.write(`${pack.id}: ok (${(statSync(zip).size / 1e6).toFixed(1)} MB, ${license.file ?? "page"}: ${license.evidence})\n`);
  } catch (error) {
    failed++;
    results[pack.id] = { ...(results[pack.id] ?? {}), error: String(error.message ?? error).slice(0, 300) };
    process.stdout.write(`${pack.id}: FAILED ${error.message}\n`);
  }
}

writeFileSync(resultPath, JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
