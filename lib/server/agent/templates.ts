import "server-only";

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { SandboxClient } from "@/lib/server/sandbox/client";
import type { GamePlan } from "@/lib/workspace/plan";
import type { GameBrief } from "@/lib/workspace/types";

import bundled from "./templates.generated.json";

export type TemplateFile = { path: string; content: string };
export type ChecklistItem = {
  id: string;
  label: string;
  file: string;
  minChangedLines?: number;
  gone?: string[];
  optional?: boolean;
};
export type GameTemplate = {
  id: string;
  name: string;
  description: string;
  genres: string[];
  match: string[];
  editable?: string[];
  context?: string[];
  checklist?: ChecklistItem[];
  touch?: boolean;
  exclude?: string[];
  purposes?: Record<string, string>;
  themeDefaults?: Record<string, unknown>;
  version: string;
  doc: string;
  files: TemplateFile[];
};
export type TemplateBundle = { templates: GameTemplate[] };

export const TEMPLATE_MARKER = "TEMPLATE.md";
const TEMPLATE_META = "src/game/.template.json";

export function readTemplates(filesDir: string): TemplateBundle {
  const root = join(filesDir, "templates");
  if (!existsSync(root)) return { templates: [] };
  const templates: GameTemplate[] = [];
  for (const id of readdirSync(root).sort()) {
    const dir = join(root, id);
    if (!statSync(dir).isDirectory() || !existsSync(join(dir, "template.json"))) continue;
    const meta = JSON.parse(readFileSync(join(dir, "template.json"), "utf8")) as Omit<GameTemplate, "version" | "doc" | "files">;
    const files: TemplateFile[] = [];
    const walk = (rel: string) => {
      for (const name of readdirSync(join(dir, rel)).sort()) {
        const path = rel ? `${rel}/${name}` : name;
        if (statSync(join(dir, path)).isDirectory()) walk(path);
        else if (/\.(ts|md|json|css|html)$/.test(name) && path !== "template.json") files.push({ path, content: readFileSync(join(dir, path), "utf8") });
      }
    };
    walk("src");
    const doc = readFileSync(join(dir, TEMPLATE_MARKER), "utf8");
    files.push({ path: "vite.config.ts", content: readFileSync(join(filesDir, "vite.config.ts"), "utf8") });
    const hash = createHash("sha256");
    for (const f of files) hash.update(`${f.path}\n${f.content}\n`);
    hash.update(doc);
    templates.push({ ...meta, id: meta.id ?? id, version: hash.digest("hex").slice(0, 12), doc, files });
  }
  return { templates };
}

export function listTemplates(bundle: TemplateBundle = bundled as TemplateBundle): GameTemplate[] {
  return bundle.templates;
}

export function touchTemplates(bundle: TemplateBundle = bundled as TemplateBundle): GameTemplate[] {
  return bundle.templates.filter((t) => t.touch === true);
}

export function getTemplate(id: string, bundle: TemplateBundle = bundled as TemplateBundle): GameTemplate | undefined {
  return bundle.templates.find((t) => t.id === id);
}

export function selectTemplate(brief: Pick<GameBrief, "title" | "pitch" | "loop"> | null, plan: Pick<GamePlan, "genre"> | null, bundle: TemplateBundle = bundled as TemplateBundle): GameTemplate | null {
  const text = brief ? `${brief.title}\n${brief.pitch}\n${brief.loop}` : "";
  const fits = (t: GameTemplate) => !(t.exclude ?? []).some((re) => new RegExp(re, "i").test(text));
  const byKeyword = bundle.templates.find((t) => fits(t) && t.match.some((re) => new RegExp(re, "i").test(text)));
  if (byKeyword) return byKeyword;
  return (plan && bundle.templates.find((t) => fits(t) && t.genres.includes(plan.genre))) ?? null;
}

export async function applyTemplate(sandbox: SandboxClient, gameId: string, template: GameTemplate): Promise<string[]> {
  const encoder = new TextEncoder();
  const written: string[] = [];
  for (const file of template.files) {
    await sandbox.writeFile(gameId, file.path, encoder.encode(file.content));
    written.push(file.path);
  }
  await sandbox.writeFile(gameId, TEMPLATE_MARKER, encoder.encode(template.doc));
  await sandbox.writeFile(gameId, TEMPLATE_META, encoder.encode(`${JSON.stringify({ template: template.id, version: template.version }, null, 2)}\n`));
  return [...written, TEMPLATE_MARKER, TEMPLATE_META];
}

export function workspaceTemplate(paths: Iterable<string>, meta: string | null = null, bundle: TemplateBundle = bundled as TemplateBundle): GameTemplate | null {
  const set = new Set(paths);
  if (!set.has(TEMPLATE_MARKER)) return null;
  const id = templateIdFromMeta(meta);
  if (id) return getTemplate(id, bundle) ?? null;
  return bundle.templates.length === 1 ? bundle.templates[0]! : null;
}

export const TEMPLATE_META_PATH = TEMPLATE_META;

export function templateIdFromMeta(meta: string | null): string | null {
  if (!meta) return null;
  try {
    const parsed = JSON.parse(meta) as { template?: unknown };
    return typeof parsed.template === "string" ? parsed.template : null;
  } catch {
    return null;
  }
}

export function planForTemplate(plan: GamePlan, template: GameTemplate): GamePlan {
  const files = template.files
    .filter((f) => f.path.startsWith("src/") && f.path.endsWith(".ts"))
    .map((f) => ({ path: f.path, purpose: template.purposes?.[f.path] ?? purposeOf(f.path) }));
  const acceptance = [
    ...plan.acceptance,
    "Theme customized: title, words, palette, sky, models, music match the brief (not the template's defaults)",
  ].slice(0, 12);
  return { ...plan, files: files.slice(0, 20), acceptance };
}

function purposeOf(path: string): string {
  const purposes: Record<string, string> = {
    "src/main.ts": "Wires the systems; run state machine",
    "src/game/theme.ts": "World, names, colors, models, music (customize first)",
    "src/game/config.ts": "Feel and difficulty numbers",
    "src/game/ui.ts": "Title, HUD, pause, game over, shop, missions screens",
    "src/game/powerups.ts": "Power-up pickups and icons",
    "src/game/missions.ts": "Missions",
  };
  return purposes[path] ?? "Template system (see TEMPLATE.md)";
}

export function templateInstructions(template: GameTemplate, fresh: boolean): string {
  return `# This game is built on the "${template.name}" template
${fresh ? "GameSmith has just copied the template into the project: it runs and looks finished. Do NOT rewrite it. Make it this player's game by editing theme.ts first, then config.ts, then add the hook. Read only the files you change.\n" : ""}${template.doc}`;
}
