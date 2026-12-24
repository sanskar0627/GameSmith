import { THEME } from "./theme";

/** Progress kept between visits (localStorage; ignored where storage is blocked). */
export type MissionState = { id: string; progress: number; done: boolean };

export type Save = {
  best: number;
  coins: number;
  /** Skin ids owned and the one in use. */
  owned: string[];
  skin: string;
  /** Hoverboards in stock (each lasts one use). */
  boards: number;
  /** Magnet upgrade level (each adds seconds). */
  magnetLevel: number;
  /** Completed mission sets: the base score multiplier is level + 1. */
  level: number;
  missions: MissionState[];
  runs: number;
};

const KEY = `${THEME.id}-save-v1`;

function fresh(): Save {
  const free = THEME.skins.filter((s) => s.price === 0).map((s) => s.id);
  return { best: 0, coins: 0, owned: free, skin: free[0] ?? THEME.skins[0]?.id ?? "", boards: 2, magnetLevel: 0, level: 0, missions: [], runs: 0 };
}

export function loadSave(): Save {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const data = { ...fresh(), ...(JSON.parse(raw) as Partial<Save>) };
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
    /* storage blocked (private mode, sandboxed iframe): progress lasts this visit */
  }
}
