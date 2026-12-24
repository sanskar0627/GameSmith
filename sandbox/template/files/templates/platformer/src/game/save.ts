import { LEVELS } from "./levels";
import { THEME } from "./theme";

export type LevelRecord = { stars: boolean[]; bestTime: number | null; bestCoins: number; done: boolean };

export type Save = { skin: string; levels: Record<string, LevelRecord>; deaths: number };

const KEY = `${THEME.id}-save-v1`;

export function blankRecord(): LevelRecord {
  return { stars: [false, false, false], bestTime: null, bestCoins: 0, done: false };
}

function fresh(): Save {
  return { skin: THEME.skins[0]?.id ?? "", levels: Object.fromEntries(LEVELS.map((l) => [l.id, blankRecord()])), deaths: 0 };
}

export function totalStars(save: Save): number {
  return Object.values(save.levels).reduce((n, r) => n + r.stars.filter(Boolean).length, 0);
}

export function unlocked(save: Save, index: number): boolean {
  if (index === 0) return true;
  const prev = LEVELS[index - 1];
  return !!prev && !!save.levels[prev.id]?.done;
}

export function loadSave(): Save {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const parsed = JSON.parse(raw) as Partial<Save>;
    const data = { ...fresh(), ...parsed, levels: { ...fresh().levels, ...(parsed.levels ?? {}) } };
    if (!THEME.skins.some((s) => s.id === data.skin)) data.skin = fresh().skin;
    return data;
  } catch {
    return fresh();
  }
}

export function writeSave(save: Save) {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    return;
  }
}
