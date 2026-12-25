import { THEME } from "./theme";

export function themeModels(): string[] {
  const s = THEME.scenery;
  return [
    ...new Set([
      THEME.player.model,
      ...THEME.rivals.map((r) => r.model),
      ...s.trees.models,
      ...s.bushes.models,
      ...s.rocks.models,
      s.stands,
      ...s.tents,
      ...s.flags,
      ...s.billboards,
      s.gantry,
    ]),
  ];
}
