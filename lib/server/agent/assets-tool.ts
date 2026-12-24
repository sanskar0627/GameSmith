import "server-only";

import { tool } from "ai";
import { z } from "zod";

import manifest from "./assets-manifest.json";

/**
 * search_assets: finds models in the CC0 asset library baked into every
 * sandbox (sandbox/template/assets, built by scripts/assets). The manifest
 * is a generated copy (the app image doesn't include sandbox/). Games load
 * a result with the kit's loadModel(id).
 */

export type AssetEntry = {
  id: string;
  category: string;
  tags: string[];
  triangles: number;
  bytes: number;
  skinned: boolean;
  animations: string[];
  /** Bounding box size [x, y, z] in model units. */
  size: number[];
};
type Manifest = { version: number; totalBytes: number; packs: { id: string; name: string; author: string; license: string; models: number }[]; assets: AssetEntry[] };

const library = manifest as Manifest;
export const ASSET_CATEGORIES = [...new Set(library.assets.map((a) => a.category))].sort();

const STOP = new Set(["a", "an", "the", "of", "with", "and", "for", "model", "3d", "low", "poly"]);
const SYNONYMS: Record<string, string[]> = {
  person: ["character", "human"],
  people: ["character", "human"],
  hero: ["character"],
  dog: ["pug", "animal-dog", "dog"],
  cat: ["cat"],
  enemy: ["monster", "zombie", "skeleton", "goblin"],
  money: ["coin"],
  gem: ["jewel", "gem", "diamond"],
  house: ["house", "building"],
  skyscraper: ["skyscraper", "building"],
  subway: ["subway", "train"],
  spaceship: ["craft", "rocket", "ship"],
  gun: ["blaster", "weapon"],
  obstacle: ["barrier", "cone", "crate", "barrel"],
};

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

export type SearchInput = { query: string; category?: string; animated?: boolean; limit?: number };

/** Ranked library matches. Pure (reads the bundled manifest). */
export function searchAssets({ query, category, animated, limit = 12 }: SearchInput, assets: AssetEntry[] = library.assets) {
  const terms = words(query);
  const scored: { a: AssetEntry; score: number }[] = [];
  for (const a of assets) {
    if (category && a.category !== category) continue;
    if (animated && a.animations.length === 0) continue;
    const name = a.id.split("/")[1] ?? a.id;
    const nameWords = new Set(name.split("-"));
    const tags = new Set(a.tags);
    let score = 0;
    for (const t of terms) {
      const alts = SYNONYMS[t] ?? [];
      // The word itself counts more than its synonyms, names more than tags.
      if (nameWords.has(t)) score += 3;
      else if (alts.some((w) => nameWords.has(w))) score += 2;
      else if (tags.has(t)) score += 2;
      else if (alts.some((w) => tags.has(w))) score += 1;
      else if ([t, ...alts].some((w) => w.length > 3 && a.id.includes(w))) score += 1;
      if (a.category === t || (t === "animal" && a.tags.includes("animal"))) score += 1;
    }
    if (terms.length && score === 0) continue;
    if (animated === undefined && terms.some((t) => ["animated", "rigged", "character"].includes(t)) && a.animations.length) score += 1;
    scored.push({ a, score });
  }
  scored.sort((x, y) => y.score - x.score || x.a.bytes - y.a.bytes || x.a.id.localeCompare(y.a.id));
  return scored.slice(0, Math.max(1, Math.min(limit, 30))).map(({ a }) => ({
    id: a.id,
    category: a.category,
    size: a.size.map((v) => Math.round(v * 100) / 100),
    triangles: a.triangles,
    kb: Math.round(a.bytes / 1024),
    ...(a.animations.length ? { animations: a.animations.slice(0, 16) } : {}),
  }));
}

export function assetTools() {
  return {
    search_assets: tool({
      description:
        "Search the built-in CC0 3D model library (Kenney and Quaternius: characters with animations, animals, vehicles and trains, buildings, nature, props, pickups, weapons). Returns ids for loadModel(id) from the kit, with size (model units), triangles, file size and animation clip names.",
      inputSchema: z.object({
        query: z.string().min(1).max(120).describe('What you need, e.g. "rigged character run jump", "subway train", "palm tree", "gold coin"'),
        category: z.enum(ASSET_CATEGORIES as [string, ...string[]]).optional(),
        animated: z.boolean().optional().describe("Only models with animation clips"),
        limit: z.number().int().min(1).max(30).optional(),
      }),
      execute: async (input) => {
        const results = searchAssets(input);
        return {
          results,
          note: results.length
            ? 'Load with: const m = await loadModel("<id>", { height: 1.8 }); scene.add(m.scene); clips: m.clip("Run"). Write ids as full string literals.'
            : `Nothing matched. Try simpler words or a category: ${ASSET_CATEGORIES.join(", ")}.`,
        };
      },
    }),
  };
}

/** Prompt section about the library (rides with the per-game context). */
export const ASSETS_DOCS = `# 3D models (asset library)
Every project has a built-in library of ${library.assets.length} CC0 low-poly models (Kenney, Quaternius) on disk: no network needed. Find them with search_assets, then in code:
- import { loadModel, preloadModels } from "./kit" (or "../kit"). const m = await loadModel(id, { height?, fit?, ground?=true }) -> { scene (Group to add), animations, clip(...names), size }. Cached per id; each call returns a clone (skinned meshes included). preloadModels([ids]) behind the title screen.
- Animate: const mixer = new AnimationMixer(m.scene); mixer.clipAction(m.clip("Run", "run")!).play(); mixer.update(dt). Quaternius characters: Idle, Walk, Run, Jump, Roll, Death, Punch, Victory... Kenney animated packs use lowercase names (idle, walk, run/sprint, jump).
- Library models face +z. Use them for characters, vehicles, buildings and props instead of primitive stand-ins; keep procedural art for effects, terrain and UI. For many copies of one static model, merge it into an InstancedMesh.
- Write ids as full string literals ("kenney-train/train-locomotive-a"): the publish build copies only ids it finds in the code.`;
