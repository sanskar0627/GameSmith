import { readFileSync } from "node:fs";

import { z } from "zod";

export const TARGETS = ["web", "mobile-portrait", "mobile-landscape"] as const;
export type EvalTarget = (typeof TARGETS)[number];

export const VIEWPORTS: Record<EvalTarget, { width: number; height: number }> = {
  web: { width: 1280, height: 720 },
  "mobile-portrait": { width: 390, height: 844 },
  "mobile-landscape": { width: 844, height: 390 },
};

const replaySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("template"), title: z.string().min(1).max(60), accent: z.string().regex(/^#[0-9a-f]{6}$/i).optional() }),
  z.object({ kind: z.literal("fixture"), fixture: z.string().regex(/^[a-z0-9-]+$/) }),
  z.object({ kind: z.literal("cassette"), cassette: z.string().regex(/^[a-z0-9-]+$/) }),
]);

const briefSchema = z.object({
  title: z.string().min(1).max(60),
  pitch: z.string().min(1).max(280),
  loop: z.string().min(1).max(280),
  goal: z.string().max(160),
  challenge: z.string().max(160),
  controls: z.array(z.object({ keys: z.array(z.string()).min(1), action: z.string() })).max(8),
  world: z.string().max(200),
  style: z.string().max(120),
  feel: z.string().max(120),
});

export const promptSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  prompt: z.string().min(8).max(500),
  genre: z.string().min(1),
  complexity: z.enum(["simple", "medium", "complex"]),
  target: z.enum(TARGETS),
  template: z.string().nullable(),
  brief: briefSchema.optional(),
  replay: replaySchema.optional(),
});

export const suiteSchema = z.object({
  version: z.number().int().min(1),
  prompts: z.array(promptSchema).min(1),
});

export type EvalPrompt = z.infer<typeof promptSchema>;
export type EvalSuite = z.infer<typeof suiteSchema>;
export type EvalBrief = z.infer<typeof briefSchema>;

export function parseSuite(raw: unknown): EvalSuite {
  const suite = suiteSchema.parse(raw);
  const ids = new Set<string>();
  for (const p of suite.prompts) {
    if (ids.has(p.id)) throw new Error(`Duplicate eval prompt id: ${p.id}`);
    ids.add(p.id);
    if (p.replay && !p.brief) throw new Error(`Eval prompt ${p.id} has a replay but no brief`);
    if (p.replay?.kind === "template" && !p.template) throw new Error(`Eval prompt ${p.id} replays a template but names none`);
  }
  return suite;
}

export function loadSuite(path: string): EvalSuite {
  return parseSuite(JSON.parse(readFileSync(path, "utf8")));
}

export type SelectOptions = { deterministic?: boolean; ids?: string[]; genres?: string[]; templates?: string[]; limit?: number };

export function selectPrompts(suite: EvalSuite, options: SelectOptions = {}): EvalPrompt[] {
  let list = suite.prompts;
  if (options.deterministic) list = list.filter((p) => p.replay);
  if (options.ids?.length) list = list.filter((p) => options.ids!.includes(p.id));
  if (options.genres?.length) list = list.filter((p) => options.genres!.includes(p.genre));
  if (options.templates?.length) list = list.filter((p) => p.template && options.templates!.includes(p.template));
  return options.limit ? list.slice(0, options.limit) : list;
}
