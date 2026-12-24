import { defineTunables } from "../kit";

export const T = defineTunables({
  car: {
    topSpeed: { value: 32, min: 10, max: 70, step: 1 },
    sandSpeed: { value: 14, min: 4, max: 40, step: 1 },
    boostSpeed: { value: 12, min: 0, max: 30, step: 1 },
    acceleration: { value: 22, min: 5, max: 60, step: 1 },
    steering: { value: 1.8, min: 0.5, max: 4, step: 0.1 },
    driftSteering: { value: 2.6, min: 0.5, max: 5, step: 0.1 },
    grip: { value: 9, min: 1, max: 20, step: 0.5 },
    driftGrip: { value: 2.2, min: 0.5, max: 8, step: 0.1 },
    boostFill: { value: 0.5, min: 0.1, max: 2, step: 0.05 },
  },
  race: {
    laps: { value: 3, min: 1, max: 9, step: 1 },
    countdown: { value: 1.5, min: 0, max: 4, step: 0.5 },
  },
  colors: {
    paint: "#2d6a8e",
    cabin: "#ffe3a3",
    gate: "#ffe3a3",
    skid: "#3a2a2a",
  },
  skidMarks: true,
});
