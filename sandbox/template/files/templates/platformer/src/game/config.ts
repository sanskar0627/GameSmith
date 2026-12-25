export const CONFIG = {
  player: {
    radius: 0.38,
    height: 0.9,
    modelHeight: 1.7,
    speed: 7.2,
    acceleration: 16,
    jumpSpeed: 11.5,
    gravity: -30,
    fallGravityBoost: 1.35,
    jumpCut: 0.45,
    coyoteTime: 0.12,
    maxSlope: 48,
    step: 0.4,
    hearts: 3,
    invulnerable: 1.4,
    knockback: 7,
    stompBounce: 10,
    springSpeed: 20.5,
  },

  enemy: {
    height: 1.0,
    radius: 0.55,
    speed: 1.8,
    stompWindow: 0.35,
  },

  world: {
    killY: -14,
    coinRadius: 0.85,
    starRadius: 1.1,
    checkpointRadius: 1.6,
    goalRadius: 1.8,
    springRadius: 0.9,
    hazardRadius: 0.65,
    platformDepth: 0.6,
    sideFill: 0.6,
  },

  camera: {
    fov: 55,
    distance: 9,
    height: 5.2,
    lookHeight: 1.2,
    damping: 5,
    portraitPullback: 6,
    portraitRaise: 3,
    introSeconds: 3.2,
  },

  score: { coin: 10, star: 500, stomp: 100, timeBonusPerSecond: 20, timeBonusFrom: 120 },

  feel: {
    hitStopStomp: 0.08,
    hitStopHurt: 0.12,
    coinWindow: 0.9,
    retryBlend: 0.35,
  },

  quality: {
    maxPixelRatioTouch: 1.5,
    maxPixelRatioDesktop: 2,
  },
} as const;
