import { THEME } from "./theme";

export type Save = {
  racer: string;
  bestRace: number | null;
  bestLap: number | null;
  wins: number;
  podiums: number;
  races: number;
};

const KEY = `${THEME.id}-save-v1`;

function fresh(): Save {
  return { racer: THEME.player.id, bestRace: null, bestLap: null, wins: 0, podiums: 0, races: 0 };
}

export function loadSave(): Save {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const data = { ...fresh(), ...(JSON.parse(raw) as Partial<Save>) };
    if (![THEME.player, ...THEME.rivals].some((r) => r.id === data.racer)) data.racer = THEME.player.id;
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
