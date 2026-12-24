import "server-only";

import { tool, type ToolSet } from "ai";
import { z } from "zod";

import type { SandboxClient } from "@/lib/server/sandbox/client";
import type { GamePlan } from "@/lib/workspace/plan";

import { ELIDE_CHUNK, KEEP_STEPS } from "./compaction";
import { generateAssetTool, type AssetToolDeps } from "./generate-asset-tool";
import { applyEdits, editPreview, sliceLines } from "./edits";
import { contentHash } from "./filemap";
import { assetTools } from "./assets-tool";
import { ASK_TOOL, BRIEF_TOOL } from "./history";

/**
 * The agent's tools. File tools run against the game's sandbox (the run
 * already checked ownership). ask_player and propose_brief have no execute:
 * calling one ends the turn and the player's response comes back as the tool
 * result in the next run. checkpoint verifies and saves a playable version.
 */

const MAX_READ_CHARS = 40_000;
const MAX_WRITE_CHARS = 200_000;
/** The sandbox needs them to start (see sandbox/template/entrypoint.sh). */
const LOCKED = new Set(["package.json", "vite.config.ts", "package-lock.json"]);
const PROTECTED = /^(node_modules|\.vite|dist|\.git)(\/|$)/;

const path = z.string().min(1).max(200).describe("Path relative to the project root, like src/game/player.ts");

export type CheckpointResult =
  | { saved: true; version: number; label: string; playtest?: string; warnings?: string[]; review?: string[] }
  | { saved: false; problems: string[]; attempt: number; note: string };

export type ToolDeps = {
  gameId: string;
  sandbox: SandboxClient;
  /** Verifies, then saves a version (snapshot + game_versions row) or returns problems. */
  checkpoint: (label: string) => Promise<CheckpointResult>;
  /** Called after every successful write/edit/delete with the new content (null when deleted). */
  onChange?: (path: string, content: string | null) => void;
  updatePlan?: (changes: Partial<GamePlan>) => Promise<GamePlan>;
  remember?: (notes: { decisions?: string[]; preferences?: string[]; issues?: string[]; fixed?: string[] }) => Promise<void>;
  /** The current step number (for the read cache; see compaction.ts). */
  step?: () => number;
  /** Generated assets (generate_asset). Without it the tool isn't offered. */
  assets?: AssetToolDeps;
};

export type FileChange = { added: number; removed: number };

/** Lines added and removed, by multiset difference (cheap, good enough for a badge). */
export function lineChange(before: string, after: string): FileChange {
  const count = new Map<string, number>();
  for (const line of before.split("\n")) count.set(line, (count.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of after.split("\n")) {
    const n = count.get(line) ?? 0;
    if (n > 0) count.set(line, n - 1);
    else added++;
  }
  let removed = 0;
  for (const n of count.values()) removed += n;
  if (before === "") removed = 0;
  return { added, removed };
}

const decoder = new TextDecoder();

async function readText(sandbox: SandboxClient, gameId: string, file: string): Promise<string | null> {
  try {
    return decoder.decode(await sandbox.readFile(gameId, file));
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

function clean(file: string): string {
  return file.trim().replace(/^\.\//, "").replace(/^\/+/, "");
}

export function agentTools(deps: ToolDeps) {
  const { gameId, sandbox } = deps;
  const step = deps.step ?? (() => 0);
  /** What the model has seen in this run: path -> { hash, step, how }. Reads stay in context; written bodies get elided. */
  const seen = new Map<string, { hash: string; step: number; how: "read" | "write"; reads: number }>();
  const stillVisible = (atStep: number) => {
    const elided = Math.max(0, Math.floor((step() - KEEP_STEPS) / ELIDE_CHUNK) * ELIDE_CHUNK);
    return atStep >= elided;
  };

  const guard = (raw: string): string => {
    const file = clean(raw);
    if (file.split("/").includes("..")) throw new Error(`${raw} is outside the project.`);
    if (PROTECTED.test(file)) throw new Error(`${file} is generated or managed by GameSmith. Leave it alone.`);
    if (LOCKED.has(file)) throw new Error(`${file} is managed by GameSmith. Leave it as it is.`);
    return file;
  };

  const save = async (file: string, before: string, after: string) => {
    await sandbox.writeFile(gameId, file, new TextEncoder().encode(after));
    seen.set(file, { hash: contentHash(after), step: step(), how: "write", reads: 0 });
    deps.onChange?.(file, after);
    return { path: file, ...lineChange(before, after), lines: after.split("\n").length };
  };

  return {
    ...assetTools(),
    list_files: tool({
      description: "List the project's source files with sizes (no node_modules or build output).",
      inputSchema: z.object({}),
      execute: async () => {
        const files = await sandbox.listFiles(gameId);
        const kit = files.filter((f) => f.path.startsWith("src/kit/")).length;
        return {
          files: files.filter((f) => !f.path.startsWith("src/kit/")).map((f) => `${f.path} (${f.size} B)`),
          kit: kit ? `src/kit/ has ${kit} files (the kit, documented in your instructions)` : undefined,
        };
      },
    }),
    read_file: tool({
      description:
        "Read a text file, or only lines from..to (1-based, inclusive, numbered). Reading an unchanged file you already have returns a short note instead.",
      inputSchema: z.object({ path, from: z.number().int().min(1).optional(), to: z.number().int().min(1).optional() }),
      execute: async ({ path: raw, from, to }) => {
        const file = clean(raw);
        const text = await readText(sandbox, gameId, file);
        if (text === null) throw new Error(`${file} does not exist. Use list_files to see what exists.`);
        const hash = contentHash(text);
        const ranged = from !== undefined || to !== undefined;
        const known = seen.get(file);
        if (!ranged && known && known.hash === hash && (known.how === "read" || stillVisible(known.step))) {
          known.reads++;
          return {
            path: file,
            hash,
            unchanged: true,
            note:
              known.reads >= 2
                ? "You already have this file, unchanged, earlier in this turn. Stop re-reading: write or edit the game code now."
                : "Unchanged since you last read or wrote it in this turn. Use that copy.",
          };
        }
        if (ranged) {
          const slice = sliceLines(text, from, to);
          const numbered = slice.text
            .split("\n")
            .map((l, i) => `${slice.from + i}| ${l}`)
            .join("\n");
          return { path: file, hash, from: slice.from, to: slice.to, totalLines: slice.total, content: numbered.slice(0, MAX_READ_CHARS) };
        }
        seen.set(file, { hash, step: step(), how: "read", reads: 0 });
        if (text.length > MAX_READ_CHARS) {
          return {
            path: file,
            hash,
            content: text.slice(0, MAX_READ_CHARS),
            truncated: true,
            note: `File has ${text.split("\n").length} lines; read the rest with from/to.`,
          };
        }
        return { path: file, hash, content: text };
      },
    }),
    write_file: tool({
      description: "Create or overwrite a file with its complete content. Folders are created as needed.",
      inputSchema: z.object({ path, content: z.string().max(MAX_WRITE_CHARS) }),
      execute: async ({ path: raw, content }) => {
        const file = guard(raw);
        const before = (await readText(sandbox, gameId, file)) ?? "";
        return save(file, before, content);
      },
    }),
    edit_file: tool({
      description:
        "Change a file with exact-match edits applied in order (all or nothing). Each find must appear exactly once unless all is true. Copy find text exactly from what you read. Returns the edited lines numbered: no need to re-read the file afterwards.",
      inputSchema: z.object({
        path,
        edits: z
          .array(z.object({ find: z.string().min(1).max(20_000), replace: z.string().max(60_000), all: z.boolean().optional() }))
          .min(1)
          .max(20),
      }),
      execute: async ({ path: raw, edits }) => {
        const file = guard(raw);
        const before = await readText(sandbox, gameId, file);
        if (before === null) throw new Error(`${file} does not exist. Create it with write_file.`);
        const result = applyEdits(before, edits);
        if (!result.ok) throw new Error(result.error);
        const saved = await save(file, before, result.content);
        // The edited regions come back numbered: no need to re-read the file to check them.
        return { ...saved, replaced: result.replaced, hash: contentHash(result.content), preview: editPreview(result.content, edits) };
      },
    }),
    delete_file: tool({
      description: "Delete one file.",
      inputSchema: z.object({ path }),
      execute: async ({ path: raw }) => {
        const file = guard(raw);
        await sandbox.deleteFile(gameId, file);
        seen.delete(file);
        deps.onChange?.(file, null);
        return { path: file, deleted: true };
      },
    }),
    [ASK_TOOL]: tool({
      description:
        "Ask the player ONE design question with 2 to 4 concrete options, then stop and wait. Only when the answer changes what you build.",
      inputSchema: z.object({
        question: z.string().min(1).max(200),
        hint: z.string().max(200).optional(),
        options: z
          .array(z.object({ id: z.string().min(1).max(40), label: z.string().min(1).max(60), description: z.string().max(140).optional() }))
          .min(2)
          .max(4),
      }),
    }),
    [BRIEF_TOOL]: tool({
      description:
        "Propose the plan for the first build, then stop and wait for the player to approve or change it. Put the art direction id first in style and the genre id in loop.",
      inputSchema: z.object({
        brief: z.object({
          title: z.string().min(1).max(60),
          pitch: z.string().min(1).max(280),
          loop: z.string().max(280),
          goal: z.string().max(200),
          challenge: z.string().max(200),
          controls: z.array(z.object({ keys: z.array(z.string().max(20)).min(1).max(4), action: z.string().max(60) })).max(8),
          world: z.string().max(280),
          style: z.string().max(140),
          feel: z.string().max(140),
        }),
      }),
    }),
    update_plan: tool({
      description:
        "Change the build plan before a big change (new mechanic, new controls, different art direction). Give only the fields that change; lists replace the old ones.",
      // A lean schema keeps the tool definition small (it is sent with every call);
      // the merged plan is validated against the full schema in updatePlan.
      inputSchema: z.object({
        hook: z.string().optional(),
        coreLoop: z.string().optional(),
        mechanics: z.array(z.string()).optional(),
        controls: z.array(z.object({ keys: z.array(z.string()), action: z.string() })).optional(),
        artDirection: z.string().optional(),
        winLose: z.string().optional(),
        files: z.array(z.object({ path: z.string(), purpose: z.string() })).optional(),
        acceptance: z.array(z.string()).optional(),
      }),
      execute: async (changes) => {
        if (!deps.updatePlan) throw new Error("There is no plan yet. Propose a brief first.");
        const plan = await deps.updatePlan(changes as Partial<GamePlan>);
        return { updated: Object.keys(changes), acceptance: plan.acceptance };
      },
    }),
    remember: tool({
      description:
        "Save short notes for future turns: decisions the player made, their preferences, known issues you couldn't fix, and issues now fixed.",
      inputSchema: z.object({
        decisions: z.array(z.string().min(1).max(200)).max(5).optional(),
        preferences: z.array(z.string().min(1).max(200)).max(5).optional(),
        issues: z.array(z.string().min(1).max(200)).max(5).optional(),
        fixed: z.array(z.string().min(1).max(200)).max(5).optional(),
      }),
      execute: async (notes) => {
        await deps.remember?.(notes);
        return { saved: true };
      },
    }),
    checkpoint: tool({
      description:
        "When the change should work: GameSmith type-checks and playtests the game, then saves a playable version, or returns the problems to fix first. Give it a short label (2 to 5 words).",
      inputSchema: z.object({ label: z.string().min(1).max(60) }),
      execute: async ({ label }) => deps.checkpoint(label),
    }),
    ...(deps.assets ? { generate_asset: generateAssetTool(deps.assets) } : {}),
  } satisfies ToolSet;
}

export type AgentTools = ReturnType<typeof agentTools>;

export const FILE_TOOLS = new Set(["list_files", "read_file", "write_file", "replace_text", "edit_file", "delete_file"]);
export const WRITE_TOOLS = new Set(["write_file", "replace_text", "edit_file", "delete_file"]);
