import { z } from "zod";

export const SERVICES_CONFIG_FILE = "gamesmith.json";

export const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

const id = z.string().regex(ID_PATTERN, "Use 1 to 40 lowercase letters, digits, _ or -");

export const boardSchema = z
  .object({
    id,
    title: z.string().trim().min(1).max(40).optional(),
    order: z.enum(["desc", "asc"]).default("desc"),
    unit: z.enum(["points", "seconds", "milliseconds"]).default("points"),
    min: z.number().default(0),
    max: z.number().default(1_000_000_000),
    maxPerSecond: z.number().positive().optional(),
    minSeconds: z.number().min(0).max(86_400).optional(),
  })
  .refine((b) => b.max > b.min, { message: "max must be greater than min" });

export const achievementSchema = z.object({
  id,
  title: z.string().trim().min(1).max(60),
  description: z.string().trim().max(160).optional(),
});

export const servicesConfigSchema = z.object({
  boards: z.array(boardSchema).max(10).default([]),
  achievements: z.array(achievementSchema).max(100).default([]),
});

export type ServiceBoard = z.infer<typeof boardSchema>;
export type ServiceAchievement = z.infer<typeof achievementSchema>;
export type ServicesConfig = z.infer<typeof servicesConfigSchema>;

export const DEFAULT_BOARD: ServiceBoard = { id: "main", order: "desc", unit: "points", min: 0, max: 1_000_000_000 };

export function emptyServicesConfig(): ServicesConfig {
  return { boards: [], achievements: [] };
}

export function parseServicesConfig(text: string): { ok: true; config: ServicesConfig } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: `${SERVICES_CONFIG_FILE} is not valid JSON` };
  }
  const services = raw && typeof raw === "object" && "services" in raw ? (raw as { services: unknown }).services : raw;
  const parsed = servicesConfigSchema.safeParse(services);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `${SERVICES_CONFIG_FILE}: ${issue?.path.join(".") || "services"} ${issue?.message ?? "is invalid"}` };
  }
  const ids = new Set<string>();
  for (const board of parsed.data.boards) {
    if (ids.has(board.id)) return { ok: false, error: `${SERVICES_CONFIG_FILE}: board "${board.id}" is declared twice` };
    ids.add(board.id);
  }
  return { ok: true, config: parsed.data };
}

export function boardFor(config: ServicesConfig, boardId: string): ServiceBoard | null {
  const declared = config.boards.find((b) => b.id === boardId);
  if (declared) return declared;
  if (boardId === DEFAULT_BOARD.id && config.boards.length === 0) return DEFAULT_BOARD;
  return null;
}

export const WINDOWS = ["daily", "weekly", "all"] as const;
export type LeaderboardWindow = (typeof WINDOWS)[number];
