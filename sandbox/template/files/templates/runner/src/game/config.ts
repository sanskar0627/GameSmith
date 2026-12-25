export const CONFIG = {
  lanes: 3,
  laneWidth: 2.4,

  speed: {
    start: 12,
    max: 27,
    accel: 0.16,
    title: 0,
  },

  player: {
    height: 1.75,
    width: 0.7,
    laneSwitchTime: 0.13,
    jumpVelocity: 11.6,
    gravity: 34,
    slamVelocity: -26,
    rollTime: 0.62,
    rollHeight: 0.8,
    runCycle: 0.62,
    coyoteTime: 0.1,
    bufferTime: 0.16,
  },

  stumble: { chaserTime: 5.5 },

  chaser: {
    startGap: 1.3,
    alertGap: 1.5,
    caughtGap: 1.3,
    awayGap: 18,
    introTime: 2.2,
    sideOffset: 1.45,
    entranceDelay: 0.35,
    entranceTime: 0.45,
    entranceFrom: 3.8,
    maxWidth: 1.05,
    maxHeightRatio: 1.12,
    maxScreen: 0.3,
  },

  spawn: {
    firstRowAt: 55,
    gapStart: 26,
    gapEnd: 15,
    ahead: 170,
    behind: 25,
    trainChance: 0.34,
    lowChance: 0.18,
    highChance: 0.14,
    movingTrainChance: 0.16,
    movingTrainFrom: 400,
    movingTrainSpeed: 9,
    cars: [2, 4] as [number, number],
    rampChance: 0.45,
    busyAtMax: 1.35,
  },

  coins: {
    pool: 180,
    spacing: 2.4,
    runLength: [5, 10] as [number, number],
    chance: 0.75,
    pickupRadius: 1.0,
    hoverHeight: 0.85,
  },

  powerups: {
    chance: 0.07,
    from: 150,
    minGap: 220,
    durations: { magnet: 11, jetpack: 7, multiplier: 12 } as Record<"magnet" | "jetpack" | "multiplier", number>,
    magnetRadius: 10,
    jetpackHeight: 7.5,
  },

  board: {
    duration: 30,
    graceAfterBreak: 1.4,
  },

  score: {
    perMeter: 1,
    maxBaseMultiplier: 30,
  },

  camera: {
    fov: 64,
    offset: { x: 0, y: 3.9, z: 6.4 },
    lookAhead: 8,
    lookHeight: 1.4,
    fovAtMax: 8,
    fovJetpack: 10,
    portraitPullback: 1.2,
    portraitFov: 18,
  },

  feel: {
    hitStopStumble: 0.07,
    hitStopCrash: 0.16,
    comboWindow: 0.7,
    comboStep: 10,
    resumeCountdown: 0.9,
  },

  quality: {
    maxPixelRatioTouch: 1.5,
    maxPixelRatioDesktop: 2,
  },
} as const;

export type PowerupKind = keyof typeof CONFIG.powerups.durations;

export const LANE_X = Array.from({ length: CONFIG.lanes }, (_, i) => (i - (CONFIG.lanes - 1) / 2) * CONFIG.laneWidth);
