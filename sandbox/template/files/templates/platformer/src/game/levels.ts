export type V3 = [x: number, y: number, z: number];

export type Platform = { at: V3; size: [w: number, d: number]; depth?: number; kind?: "ground" | "float" | "stone" };
export type Mover = { from: V3; to: V3; size: [w: number, d: number]; period: number; phase?: number };
export type Patrol = { from: V3; to: V3; speed?: number };

export type Level = {
  id: string;
  name: string;
  look: number;
  start: V3;
  goal: V3;
  cameraYaw: number;
  platforms: Platform[];
  movers: Mover[];
  enemies: Patrol[];
  coins: V3[];
  stars: [V3, V3, V3];
  checkpoints: V3[];
  springs: V3[];
  hazards: V3[];
  parTime: number;
};

export function line(from: V3, to: V3, count: number): V3[] {
  return Array.from({ length: count }, (_, i) => {
    const k = count === 1 ? 0.5 : i / (count - 1);
    return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k] as V3;
  });
}

export function arc(from: V3, to: V3, height: number, count: number): V3[] {
  return line(from, to, count).map(([x, y, z], i) => {
    const k = count === 1 ? 0.5 : i / (count - 1);
    return [x, y + Math.sin(k * Math.PI) * height, z] as V3;
  });
}

export function ring(center: V3, radius: number, count: number): V3[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    return [center[0] + Math.cos(a) * radius, center[1], center[2] + Math.sin(a) * radius] as V3;
  });
}

const up = (p: V3, h = 0.9): V3 => [p[0], p[1] + h, p[2]];

export const LEVELS: Level[] = [
  {
    id: "meadow",
    name: "Sunny Meadow",
    look: 0,
    start: [0, 0, 0],
    goal: [70, 2, -2],
    cameraYaw: 0,
    parTime: 60,
    platforms: [
      { at: [1, 0, 0], size: [10, 8] },
      { at: [12, 0, 0], size: [6, 6] },
      { at: [20, 1, 0], size: [6, 6] },
      { at: [40, 1, 0], size: [8, 8] },
      { at: [47.5, 2, -3], size: [3.5, 3.5], kind: "stone" },
      { at: [52, 3, -6], size: [4, 4], kind: "stone" },
      { at: [58, 3, -6], size: [5, 5] },
      { at: [60, 9, -14], size: [5, 4], kind: "float" },
      { at: [68, 2, -2], size: [10, 8] },
    ],
    movers: [{ from: [27, 1, 0], to: [33, 1, 0], size: [3, 3], period: 5 }],
    enemies: [
      { from: [37.5, 1, 0], to: [42.5, 1, 0] },
      { from: [65, 2, 0], to: [70, 2, -4] },
    ],
    coins: [
      ...line(up([-1, 0, 0]), up([4, 0, 0]), 4),
      ...arc(up([7, 0, 0]), up([10, 0, 0]), 1.6, 3),
      ...arc(up([15, 0, 0]), up([18, 1, 0]), 1.8, 3),
      ...line(up([26, 1, 0], 1.6), up([34, 1, 0], 1.6), 5),
      ...ring(up([40, 1, 0]), 2.2, 6),
      ...arc(up([48, 2, -3]), up([52, 3, -6]), 1.5, 3),
      ...line(up([60, 9, -14]), up([61.5, 9, -14]), 2),
      ...line(up([65, 2, -2]), up([71, 2, -2]), 4),
    ],
    stars: [up([30, 1, 0], 3.4), up([60, 9, -14]), up([72, 2, 1.5])],
    checkpoints: [[38, 1, 2.5]],
    springs: [[58, 3, -6]],
    hazards: [],
  },
  {
    id: "canyon",
    name: "Canyon Climb",
    look: 1,
    start: [0, 0, 0],
    goal: [54, 11, -10],
    cameraYaw: -0.25,
    parTime: 90,
    platforms: [
      { at: [0, 0, 0], size: [8, 8] },
      { at: [8, 1, -2], size: [4, 4], kind: "stone" },
      { at: [13, 2.5, -4], size: [4, 4], kind: "stone" },
      { at: [19, 3, -4], size: [6, 7] },
      { at: [33, 3, -4], size: [6, 6] },
      { at: [33, 9, -12], size: [5, 5], kind: "float" },
      { at: [39, 4.5, -10], size: [4, 4], kind: "stone" },
      { at: [43, 7, -14], size: [4, 4], kind: "stone" },
      { at: [53, 11, -10], size: [8, 8] },
      { at: [26, 8, -12], size: [3, 3], kind: "float" },
    ],
    movers: [
      { from: [24.5, 3, -4], to: [28.5, 3, -4], size: [3, 3], period: 4 },
      { from: [38, 5, -15], to: [38, 9, -15], size: [3, 3], period: 5, phase: 0.3 },
      { from: [47, 7, -14], to: [47, 10.6, -14], size: [3, 3], period: 5.5 },
    ],
    enemies: [
      { from: [17, 3, -2], to: [21, 3, -6] },
      { from: [31, 3, -2], to: [35, 3, -6] },
      { from: [50, 11, -8], to: [56, 11, -8] },
      { from: [50, 11, -12], to: [56, 11, -12], speed: 2.4 },
    ],
    coins: [
      ...line(up([-2, 0, 0]), up([2, 0, 0]), 3),
      ...arc(up([4, 0, -1]), up([8, 1, -2]), 1.5, 3),
      ...arc(up([10, 1, -3]), up([13, 2.5, -4]), 1.5, 3),
      ...ring(up([19, 3, -4]), 2, 6),
      ...line(up([24.5, 3, -4], 1.6), up([28.5, 3, -4], 1.6), 4),
      ...line(up([33, 9, -12]), up([33, 9, -10.5]), 2),
      ...arc(up([39, 4.5, -10]), up([43, 7, -14]), 1.8, 4),
      ...line(up([51, 11, -10]), up([56, 11, -10]), 4),
    ],
    stars: [up([26, 8, -12]), up([33, 9, -12]), up([57, 11, -13])],
    checkpoints: [[19, 3, -1.5], [33, 3, -1.5]],
    springs: [[33, 3, -5.5], [22, 3, -6.5]],
    hazards: [],
  },
  {
    id: "frost",
    name: "Frost Peaks",
    look: 2,
    start: [0, 0, 0],
    goal: [78, 6, 0],
    cameraYaw: 0.2,
    parTime: 120,
    platforms: [
      { at: [0, 0, 0], size: [8, 6] },
      { at: [9, 0.5, 0], size: [5, 4] },
      { at: [16, 1.5, 1], size: [4, 4], kind: "stone" },
      { at: [23, 1.5, 1], size: [3, 3], kind: "stone" },
      { at: [30, 2, 0], size: [8, 6] },
      { at: [45, 3, 0], size: [6, 6] },
      { at: [52, 4, -3], size: [3, 3], kind: "stone" },
      { at: [57, 5, -6], size: [3, 3], kind: "stone" },
      { at: [64, 5, -6], size: [6, 5] },
      { at: [78, 6, 0], size: [9, 8] },
      { at: [64, 11, -12], size: [4, 4], kind: "float" },
    ],
    movers: [
      { from: [36, 2, 0], to: [40, 2.8, 0], size: [3, 3], period: 4 },
      { from: [69, 5, -6], to: [72, 6, -2], size: [3, 3], period: 4.5 },
      { from: [16, 1.5, -5], to: [23, 1.5, -5], size: [2.5, 2.5], period: 6 },
    ],
    enemies: [
      { from: [7.5, 0.5, 0], to: [10.5, 0.5, 0], speed: 1.4 },
      { from: [27.5, 2, -2], to: [32.5, 2, 2] },
      { from: [27.5, 2, 2], to: [32.5, 2, -2], speed: 2.2 },
      { from: [62, 5, -7], to: [66, 5, -5] },
      { from: [75, 6, -2], to: [81, 6, 2], speed: 2.4 },
    ],
    coins: [
      ...line(up([-2, 0, 0]), up([2, 0, 0]), 3),
      ...arc(up([4, 0, 0]), up([8, 0.5, 0]), 1.5, 3),
      ...arc(up([12, 0.5, 0.5]), up([16, 1.5, 1]), 1.6, 3),
      ...arc(up([18.5, 1.5, 1]), up([22.5, 1.5, 1]), 1.6, 3),
      ...ring(up([30, 2, 0]), 2.4, 8),
      ...line(up([36, 2, 0], 1.6), up([40, 2.8, 0], 1.6), 4),
      ...arc(up([46, 3, -1]), up([52, 4, -3]), 1.6, 4),
      ...arc(up([53.5, 4, -4]), up([57, 5, -6]), 1.6, 3),
      ...line(up([76, 6, 0]), up([80, 6, 0]), 4),
    ],
    stars: [up([19.5, 1.5, -5], 1.6), up([64, 11, -12]), up([82, 6, -3])],
    checkpoints: [[30, 2, 2.5], [64, 5, -3.8]],
    springs: [[66, 5, -8]],
    hazards: [
      [44, 3, 1.5],
      [45.5, 3, -1.5],
      [47, 3, 1],
      [29, 2, -2.5],
      [31, 2, 2.5],
      [78, 6, -3.5],
    ],
  },
];
