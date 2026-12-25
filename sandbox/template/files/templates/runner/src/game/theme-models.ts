import { THEME } from "./theme";

export function themeModels(): string[] {
  const o = THEME.obstacles;
  const s = THEME.scenery;
  return [
    ...new Set([
      THEME.player.model,
      ...THEME.skins.map((k) => k.model),
      THEME.chaser.model,
      o.trainFront,
      ...o.trainMiddle,
      o.trainTail,
      o.movingFront,
      o.low,
      ...s.buildings,
      ...s.props,
      ...s.skyline,
      THEME.coin.model,
    ]),
  ];
}
