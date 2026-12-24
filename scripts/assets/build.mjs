#!/usr/bin/env node
// Converts the fetched CC0 packs into the asset library baked into the
// sandbox image (sandbox/template/assets/library) and its searchable manifest.
//
//   node scripts/assets/build.mjs [--work /tmp/gs-assets] [--blender /path/to/blender]
//
// Every model becomes one GLB: deduplicated, pruned, animations resampled,
// geometry meshopt-compressed (EXT_meshopt_compression; three's GLTFLoader
// decodes it with the MeshoptDecoder that ships inside the three package, so
// nothing is fetched at runtime). Textures stay PNG: the packs use tiny
// palette textures that lossy formats would smear.
//
// Quaternius .blend files are exported through Blender when it is available
// (their FBX exports miss the run/jump/roll actions); FBX2glTF is the fallback.
// Run thumbs.mjs afterwards for the preview images.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getBounds, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, resample, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const WORK = path.resolve(opt("work", process.env.ASSETS_WORK ?? "/tmp/gs-assets"));
const BLENDER = opt("blender", process.env.BLENDER ?? "");
const OUT = path.join(repo, "sandbox/template/assets/library");
const SERVER_MANIFEST = path.join(repo, "lib/server/agent/assets-manifest.json");

const { packs } = JSON.parse(readFileSync(path.join(here, "sources.json"), "utf8"));
const fetched = JSON.parse(readFileSync(path.join(WORK, "fetched.json"), "utf8"));

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });

function globToRegex(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*" && glob[i + 2] === "/") {
      re += "(?:.*/)?";
      i += 2;
    } else if (c === "*") re += "[^/]*";
    else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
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

const slug = (s) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();

const STOP = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "glb", "gltf", "the", "and", "of", "default"]);
const CATEGORY_WORDS = [
  ["character", ["character", "animal", "pet", "person", "man", "woman", "male", "female", "robot", "zombie", "knight", "ninja", "wizard", "witch", "elf", "goblin", "viking", "pirate", "soldier", "cowboy", "doctor", "chef", "worker", "suit", "casual", "kimono", "pug", "cow", "monster", "dragon", "bat", "slime", "skeleton", "alien", "raider"]],
  ["pickup", ["coin", "gem", "jewel", "star", "heart", "key", "diamond", "pickup", "chest", "treasure", "powerup"]],
  ["vehicle", ["car", "truck", "train", "locomotive", "wagon", "carriage", "bus", "boat", "ship", "kart", "van", "taxi", "police", "ambulance", "firetruck", "sedan", "suv", "tractor", "rocket", "craft", "tram", "hatchback", "delivery"]],
  ["obstacle", ["barrier", "cone", "spike", "saw", "bomb", "trap", "crate", "barrel", "dumpster", "fence", "block-moving", "hydrant", "bin"]],
  ["nature", ["tree", "rock", "plant", "grass", "flower", "flowers", "mushroom", "mushrooms", "bush", "stone", "stones", "cactus", "log", "stump", "hedge", "crop", "palm", "pine", "cliff"]],
  ["road", ["road", "rail", "railroad", "track", "bridge", "tile", "path", "sidewalk", "crossing", "intersection", "platform", "ramp"]],
  ["building", ["building", "house", "skyscraper", "shop", "tower", "wall", "castle", "station", "roof", "door", "window", "gate", "chimney", "stall", "windmill", "watermill"]],
  ["weapon", ["weapon", "blaster", "sword", "gun", "bow", "arrow", "shield", "spear", "axe", "cannon"]],
  ["food", ["apple", "banana", "burger", "pizza", "cake", "donut", "bread", "cheese", "carrot", "fries", "sandwich", "sushi", "taco", "icecream", "cookie", "candy", "drink", "soda", "watermelon", "pumpkin", "egg", "meat", "fish"]],
];

function categorize(tokens, fallback, packCategory) {
  const joined = tokens.join("-");
  if (packCategory === "character" && !tokens.some((t) => ["aid", "item", "weapon", "shield", "wheelchair"].includes(t))) return "character";
  for (const [category, words] of CATEGORY_WORDS) {
    if (words.some((w) => (w.includes("-") ? joined.includes(w) : tokens.includes(w)))) return category;
  }
  return fallback;
}

function primitiveTriangles(prim) {
  const idx = prim.getIndices();
  const pos = prim.getAttribute("POSITION");
  const mode = prim.getMode();
  if (mode !== 4) return 0; // triangles only
  return Math.round((idx ? idx.getCount() : pos ? pos.getCount() : 0) / 3);
}

/** Exports a pack's .blend files to GLB with Blender, or its FBX with FBX2glTF. */
function convertCharacters(pack, srcDir) {
  const outDir = path.join(WORK, "converted", pack.id);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const all = walk(srcDir);
  const wanted = (file) => !pack.include || pack.include.includes(path.basename(file).replace(/\.[^.]+$/, ""));
  const blends = [...new Map(all.filter((f) => f.endsWith(".blend") && wanted(f)).map((f) => [path.basename(f), f])).values()];
  if (BLENDER && blends.length) {
    execFileSync(BLENDER, ["-b", "--factory-startup", "-P", path.join(here, "blend2glb.py"), "--", outDir, ...blends], {
      stdio: ["ignore", "ignore", "inherit"],
      maxBuffer: 256 * 1024 * 1024,
    });
  } else {
    const bin = path.join(here, "node_modules/fbx2gltf/bin", process.platform, process.platform === "win32" ? "FBX2glTF.exe" : "FBX2glTF");
    for (const fbx of all.filter((f) => f.toLowerCase().endsWith(".fbx") && wanted(f))) {
      const name = path.basename(fbx).replace(/\.[^.]+$/, "");
      execFileSync(bin, ["--binary", "--input", fbx, "--output", path.join(outDir, name)], { stdio: "ignore" });
    }
    process.stdout.write(`${pack.id}: no Blender, used FBX exports (some actions may be missing)\n`);
  }
  return readdirSync(outDir)
    .filter((f) => f.endsWith(".glb"))
    .map((f) => path.join(outDir, f));
}

/** Quaternius' 2019 characters export a near-black "Skin" material from Blender's old shader setup. */
function fixMaterials(doc) {
  for (const mat of doc.getRoot().listMaterials()) {
    const [r, g, b, a] = mat.getBaseColorFactor();
    if (/^skin$/i.test(mat.getName()) && r + g + b < 0.06) mat.setBaseColorFactor([0.8, 0.56, 0.42, a]);
    // Unlit-looking metallic defaults from converters read as black in three.
    if (!mat.getMetallicRoughnessTexture() && mat.getMetallicFactor() > 0.5 && !mat.getBaseColorTexture()) mat.setMetallicFactor(0);
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const assets = [];
const packMeta = [];
const credits = [];

for (const pack of packs) {
  const info = fetched[pack.id];
  if (!info || info.error) {
    process.stdout.write(`${pack.id}: skipped (not fetched${info?.error ? `: ${info.error}` : ""})\n`);
    continue;
  }
  const srcDir = path.join(WORK, "src", pack.id);
  let files;
  if (pack.kind === "kenney") {
    const picks = pack.pick.map(globToRegex);
    const excludes = (pack.exclude ?? []).map(globToRegex);
    files = walk(srcDir).filter((f) => {
      const rel = path.relative(srcDir, f).split(path.sep).join("/");
      return picks.some((re) => re.test(rel)) && !excludes.some((re) => re.test(path.basename(f)));
    });
  } else {
    files = convertCharacters(pack, srcDir);
  }
  const packOut = path.join(OUT, pack.id);
  mkdirSync(packOut, { recursive: true });
  let count = 0;
  let packBytes = 0;
  for (const file of files.sort()) {
    const base = path.basename(file).replace(/\.[^.]+$/, "");
    const name = slug(base);
    const doc = await io.read(file);
    fixMaterials(doc);
    await doc.transform(dedup(), weld(), resample(), prune(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
    const outFile = path.join(packOut, `${name}.glb`);
    await io.write(outFile, doc);
    const root = doc.getRoot();
    const scene = root.getDefaultScene() ?? root.listScenes()[0];
    const bounds = getBounds(scene);
    const triangles = root.listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + primitiveTriangles(p), 0), 0);
    const animations = root.listAnimations().map((a) => a.getName().split("|").pop());
    const tokens = slug(base)
      .split("-")
      .filter((t) => t && !STOP.has(t) && !/^\d+$/.test(t));
    const bytes = statSync(outFile).size;
    packBytes += bytes;
    const size = bounds.max.map((v, i) => +(v - bounds.min[i]).toFixed(3));
    assets.push({
      id: `${pack.id}/${name}`,
      pack: pack.id,
      name: base.replace(/[-_]+/g, " "),
      file: `${pack.id}/${name}.glb`,
      thumb: `thumbs/${pack.id}/${name}.png`,
      category: categorize(tokens, pack.category, pack.category),
      tags: [...new Set([...tokens, ...pack.tags])],
      triangles,
      bytes,
      skinned: root.listSkins().length > 0,
      animations,
      bounds: { min: bounds.min.map((v) => +v.toFixed(3)), max: bounds.max.map((v) => +v.toFixed(3)), size },
    });
    count++;
  }
  // Keep each pack's own license file next to its models.
  if (info.licenseFile) copyFileSync(path.join(srcDir, info.licenseFile), path.join(packOut, "License.txt"));
  packMeta.push({
    id: pack.id,
    name: pack.name,
    author: pack.author,
    page: info.page,
    download: info.download,
    license: info.license,
    licenseEvidence: info.licenseEvidence,
    sourceSha256: info.sha256,
    models: count,
    bytes: packBytes,
  });
  credits.push(`- **${pack.name}** by ${pack.author}: ${info.page} (CC0 1.0, ${info.licenseFile ? `license file: ${info.licenseFile}` : info.licenseEvidence})`);
  process.stdout.write(`${pack.id}: ${count} models, ${(packBytes / 1e6).toFixed(2)} MB\n`);
}

assets.sort((a, b) => a.id.localeCompare(b.id));
const totalBytes = assets.reduce((n, a) => n + a.bytes, 0);
const manifest = { version: 1, license: "CC0-1.0", root: "/assets/", totalBytes, packs: packMeta, assets };
writeFileSync(path.join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 1)}\n`);
// The app's copy (sandbox/ is outside the app's Docker context).
const lean = {
  version: 1,
  totalBytes,
  packs: packMeta.map(({ id, name, author, page, license, models }) => ({ id, name, author, page, license, models })),
  assets: assets.map(({ id, category, tags, triangles, bytes, skinned, animations, bounds }) => ({
    id,
    category,
    tags,
    triangles,
    bytes,
    skinned,
    animations,
    size: bounds.size,
  })),
};
writeFileSync(SERVER_MANIFEST, `${JSON.stringify(lean)}\n`);
writeFileSync(
  path.join(OUT, "CREDITS.md"),
  `# Asset library credits\n\nEvery model here is CC0 1.0 (public domain). Credit is not required, but thank you to:\n\n${credits.join("\n")}\n\nBuilt by scripts/assets (fetch.mjs, build.mjs, thumbs.mjs). Source archives and their sha256 are in manifest.json.\n`,
);
process.stdout.write(`total: ${assets.length} models, ${(totalBytes / 1e6).toFixed(1)} MB\n`);
