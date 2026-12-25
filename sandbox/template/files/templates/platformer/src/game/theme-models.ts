import { THEME, type LevelLook } from "./theme";

export function themeModels(look: LevelLook | null = null): string[] {
  const p = THEME.pickups;
  return [
    ...new Set([
      ...THEME.skins.map((s) => s.model),
      THEME.enemy.model,
      p.coin,
      p.star,
      p.heart,
      p.checkpoint,
      p.goal,
      p.spring,
      p.hazard,
      ...(look ? [...look.decor, ...look.backdrop] : THEME.looks.flatMap((l) => [...l.decor, ...l.backdrop])),
    ]),
  ];
}
