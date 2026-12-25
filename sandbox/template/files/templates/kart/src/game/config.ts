export type TrackPoint = [x: number, z: number];

export type BoostPad = { at: number; offset: number };

export const CONFIG = {
  laps: 3,
  rivals: 4,
  countdown: 3,

  track: {
    points: [
      [0, 60],
      [0, -40],
      [10, -80],
      [40, -97],
      [75, -84],
      [88, -48],
      [72, -16],
      [80, 16],
      [114, 28],
      [140, 6],
      [150, -40],
      [176, -72],
      [212, -64],
      [224, -20],
      [208, 32],
      [172, 72],
      [120, 96],
      [60, 102],
      [18, 92],
    ] satisfies TrackPoint[] as TrackPoint[],
    width: 14,
    curb: 1.3,
    shoulder: 5,
    wallHeight: 1.1,
    samples: 900,
    boostPads: [
      { at: 0.06, offset: 0 },
      { at: 0.4, offset: -0.25 },
      { at: 0.63, offset: 0.2 },
      { at: 0.86, offset: 0 },
    ] satisfies BoostPad[] as BoostPad[],
    padLength: 6,
  },

  kart: {
    maxSpeed: 30,
    reverseSpeed: 8,
    accel: 15,
    brake: 30,
    coastDrag: 4,
    offroadMaxSpeed: 15,
    offroadDrag: 18,
    steerRate: 2.2,
    steerAtSpeed: 0.55,
    grip: 9,
    radius: 1.05,
    wallBounce: 0.35,
    wallSpeedKeep: 0.62,
  },

  drift: {
    minSpeed: 11,
    baseRate: 1.0,
    steerRange: 0.85,
    slipAngle: 0.42,
    grip: 2.4,
    charge: [0.7, 1.5, 2.4] as [number, number, number],
    boost: [0.6, 1.1, 1.7] as [number, number, number],
  },

  boost: {
    extraSpeed: 12,
    accel: 40,
    padSeconds: 1.1,
    startSeconds: 1.3,
    startWindow: 0.35,
  },

  ai: {
    lookAhead: 9,
    lookAheadPerSpeed: 0.45,
    steerGain: 2.4,
    cornerGrip: 26,
    apex: 0.42,
    lineSmoothing: 0.18,
    skill: [0.95, 0.93, 0.9, 0.87, 0.85, 0.83, 0.8] as number[],
    laneOffsets: [-0.18, 0.18, -0.08, 0.1, 0, -0.22, 0.22] as number[],
    rubberBand: { ahead: 0.0035, behind: 0.006, maxSlow: 0.16, maxFast: 0.14 },
    mistakeChance: 0.0025,
  },

  grid: { rowGap: 7, laneGap: 4.2, behindLine: 8 },

  camera: {
    fov: 62,
    distance: 5.4,
    height: 2.4,
    lookHeight: 1.1,
    damping: 9,
    portraitPullback: 3.4,
    portraitRaise: 1.6,
    boostKick: 9,
    titleOrbit: { radius: 9, height: 3.2, speed: 0.22 },
  },

  feel: {
    hitStopImpact: 9,
    chainWindow: 3.5,
  },

  quality: {
    maxPixelRatioTouch: 1.5,
    maxPixelRatioDesktop: 2,
  },
} as const;

export const KART_COUNT = CONFIG.rivals + 1;
