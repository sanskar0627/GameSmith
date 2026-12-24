import { defineTunables } from "../kit";

export const T = defineTunables({
  player: {
    speed: { value: 6.5, min: 2, max: 14, step: 0.1 },
    jumpSpeed: { value: 12, min: 4, max: 24, step: 0.5 },
    gravity: { value: -30, min: -80, max: -5, step: 1 },
  },
  world: {
    pickupRadius: { value: 1.1, min: 0.4, max: 3, step: 0.05 },
    fallLimit: { value: -12, min: -40, max: -4, step: 1 },
    bridgeSpeed: { value: 1.2, min: 0, max: 4, step: 0.05 },
    crystalSpin: { value: 2, min: 0, max: 8, step: 0.1 },
  },
  colors: {
    sky: "#bfe6ff",
    ground: "#c9f2c7",
    primary: "#ff9fb2",
    secondary: "#a79bff",
    accent: "#ffd27a",
    glow: "#fff4d6",
  },
});
