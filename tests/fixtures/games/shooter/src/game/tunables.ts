import { defineTunables } from "../kit";

export const T = defineTunables({
  ship: {
    speed: { value: 9, min: 3, max: 20, step: 0.5 },
    dashSpeed: { value: 22, min: 8, max: 40, step: 1 },
    fireDelay: { value: 0.11, min: 0.03, max: 0.5, step: 0.01 },
    bulletSpeed: { value: 26, min: 8, max: 60, step: 1 },
    invulnerable: { value: 0.8, min: 0, max: 3, step: 0.1 },
  },
  swarm: {
    chaserSpeed: { value: 4, min: 1, max: 10, step: 0.1 },
    tankSpeed: { value: 2.2, min: 0.5, max: 6, step: 0.1 },
    tankChance: { value: 0.25, min: 0, max: 1, step: 0.01 },
    waveBreak: { value: 1.2, min: 0.2, max: 5, step: 0.1 },
  },
  colors: {
    ship: "#19e3ff",
    chaser: "#ff2fd6",
    tank: "#ff8a3d",
    bullet: "#19e3ff",
    walls: "#19e3ff",
  },
});
