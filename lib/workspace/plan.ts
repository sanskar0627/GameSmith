import { z } from "zod";

/**
 * The build plan and project memory. Client-safe (types + zod), stored in
 * `game_memory` and shown in the workspace.
 */

export const planSchema = z.object({
  /** Genre playbook id (lib/server/agent/knowledge/genres.ts), or "custom". */
  genre: z.string().min(1).max(40),
  /** Art direction preset id (knowledge/styles.ts), or "custom". */
  style: z.string().min(1).max(40),
  title: z.string().min(1).max(60),
  /** The one signature idea that makes this game not generic (twist mechanic, striking motif). */
  hook: z.string().min(1).max(240),
  coreLoop: z.string().min(1).max(400),
  mechanics: z.array(z.string().min(1).max(200)).min(1).max(12),
  controls: z.array(z.object({ keys: z.array(z.string().min(1).max(24)).min(1).max(6), action: z.string().min(1).max(60) })).min(1).max(10),
  camera: z.string().max(200),
  physics: z.string().max(240),
  artDirection: z.string().max(400),
  audio: z.string().max(240),
  winLose: z.string().min(1).max(240),
  files: z.array(z.object({ path: z.string().min(1).max(120), purpose: z.string().min(1).max(160) })).min(1).max(16),
  /** Concrete checks the finished build must pass (playtest + review use them). */
  acceptance: z.array(z.string().min(1).max(160)).min(2).max(12),
});

export type GamePlan = z.infer<typeof planSchema>;

/** Things worth remembering about a game across runs. Bounded lists, newest last. */
export type MemoryNotes = {
  /** Design decisions the player made or approved ("lanes, not free movement"). */
  decisions: string[];
  /** Known problems not fixed yet (from playtests or the agent). */
  issues: string[];
  /** Player taste ("likes it hard", "no music"). */
  preferences: string[];
};

export const NOTE_LIMITS: Record<keyof MemoryNotes, number> = { decisions: 20, issues: 12, preferences: 12 };

export function emptyNotes(): MemoryNotes {
  return { decisions: [], issues: [], preferences: [] };
}

export type FileEntry = {
  /** Short content hash; changes whenever the file does. */
  hash: string;
  lines: number;
  /** One line: the file's leading comment, else its exports. */
  summary: string;
  /** Size and mtime from the sandbox listing, to skip re-reading unchanged files. */
  size?: number;
  mtime?: number;
};

export type FileMap = Record<string, FileEntry>;
