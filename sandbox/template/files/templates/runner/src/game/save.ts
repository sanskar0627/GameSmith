import { services } from "../kit";
import { THEME } from "./theme";

export type MissionState = { id: string; progress: number; done: boolean };

export type Save = {
  best: number;
  coins: number;
  owned: string[];
  skin: string;
  boards: number;
  magnetLevel: number;
  level: number;
  missions: MissionState[];
  runs: number;
  savedAt: number;
};

const KEY = `${THEME.id}-save-v1`;
export const SAVE_SLOT = "progress";
const SYNC_TIMEOUT_MS = 15_000;
let synced = false;

function fresh(): Save {
  const free = THEME.skins.filter((s) => s.price === 0).map((s) => s.id);
  return { best: 0, coins: 0, owned: free, skin: free[0] ?? THEME.skins[0]?.id ?? "", boards: 2, magnetLevel: 0, level: 0, missions: [], runs: 0, savedAt: 0 };
}

const count = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback);

export function normalizeSave(raw: unknown): Save {
  const base = fresh();
  if (!raw || typeof raw !== "object") return base;
  const data = raw as Partial<Save>;
  const owned = Array.isArray(data.owned) ? data.owned.filter((id): id is string => typeof id === "string" && THEME.skins.some((s) => s.id === id)) : [];
  const save: Save = {
    best: count(data.best, base.best),
    coins: count(data.coins, base.coins),
    owned: [...new Set([...base.owned, ...owned])],
    skin: typeof data.skin === "string" ? data.skin : base.skin,
    boards: count(data.boards, base.boards),
    magnetLevel: count(data.magnetLevel, base.magnetLevel),
    level: count(data.level, base.level),
    missions: Array.isArray(data.missions) ? data.missions.filter((m) => m && typeof m.id === "string").map((m) => ({ id: m.id, progress: count(m.progress, 0), done: m.done === true })) : [],
    runs: count(data.runs, base.runs),
    savedAt: count(data.savedAt, 0),
  };
  if (!save.owned.includes(save.skin)) save.skin = base.skin;
  return save;
}

function readLocal(): unknown {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocal(save: Save) {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    return;
  }
}

export function loadSave(): Save {
  return normalizeSave(readLocal());
}

function push(save: Save) {
  void services.save(save, SAVE_SLOT).catch(() => undefined);
}

export function writeSave(save: Save) {
  save.savedAt = Date.now();
  writeLocal(save);
  if (synced) push(save);
}

export function mergeSaves(local: Save, stored: Save): Save {
  if (stored.savedAt <= local.savedAt) return local;
  return {
    ...stored,
    best: Math.max(local.best, stored.best),
    owned: [...new Set([...stored.owned, ...local.owned])],
    runs: Math.max(local.runs, stored.runs),
  };
}

export async function syncSave(save: Save, timeoutMs = SYNC_TIMEOUT_MS): Promise<boolean> {
  const remote = await Promise.race([
    services.load<unknown>(SAVE_SLOT).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
  synced = true;
  const stored = remote ? normalizeSave(remote) : null;
  if (!stored || stored.savedAt <= save.savedAt) {
    if (save.savedAt > (stored?.savedAt ?? 0)) push(save);
    return false;
  }
  const merged = mergeSaves(save, stored);
  const keptLocal = merged.best !== stored.best || merged.owned.length !== stored.owned.length || merged.runs !== stored.runs;
  Object.assign(save, merged);
  writeLocal(save);
  if (keptLocal) push(save);
  return true;
}
