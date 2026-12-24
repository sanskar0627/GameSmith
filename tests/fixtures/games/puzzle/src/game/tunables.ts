import { defineTunables } from "../kit";

export const T = defineTunables({
  feel: {
    repeatDelay: { value: 0.18, min: 0.06, max: 0.5, step: 0.01 },
    moveTween: { value: 0.12, min: 0.04, max: 0.4, step: 0.01 },
    levelPause: { value: 1.2, min: 0.2, max: 3, step: 0.1 },
    boardSway: { value: 0.01, min: 0, max: 0.05, step: 0.001 },
  },
  colors: {
    sky: "#7fd3ff",
    floor: "#6ad16a",
    wall: "#7a5cff",
    pad: "#ffffff",
    crate: "#ff4d4d",
    crateOnPad: "#ffcc00",
    courier: "#3b6cff",
  },
  outlines: true,
});
