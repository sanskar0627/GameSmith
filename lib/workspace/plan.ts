import { z } from "zod";

export const planSchema = z.object({
  genre: z.string().min(1).max(40),
  style: z.string().min(1).max(40),
  title: z.string().min(1).max(60),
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
  acceptance: z.array(z.string().min(1).max(160)).min(2).max(12),
});

export type GamePlan = z.infer<typeof planSchema>;

export type MemoryNotes = {
  decisions: string[];
  issues: string[];
  preferences: string[];
};

export const NOTE_LIMITS: Record<keyof MemoryNotes, number> = { decisions: 20, issues: 12, preferences: 12 };

export function emptyNotes(): MemoryNotes {
  return { decisions: [], issues: [], preferences: [] };
}

export type FileEntry = {
  hash: string;
  lines: number;
  summary: string;
  size?: number;
  mtime?: number;
};

export type FileMap = Record<string, FileEntry>;
