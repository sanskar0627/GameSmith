/**
 * Gameplay tuning for the runner. Plain numbers: change feel here, not in
 * the systems. Distances are meters, times seconds, speeds meters/second.
 */
export const CONFIG = {
  lanes: 3,
  laneWidth: 2.4,

  speed: {
    start: 12,
    max: 27,
    /** Meters/second gained per second of running. */
    accel: 0.16,
    /** Speed while the title screen idles the camera. */
    title: 0,
  },

  player: {
    height: 1.75,
    width: 0.7,
    /** Seconds to slide one lane over. */
    laneSwitchTime: 0.13,
    jumpVelocity: 11.6,
    gravity: 34,
    /** Extra downward pull when the player swipes down in the air. */
    slamVelocity: -26,
    rollTime: 0.62,
    rollHeight: 0.8,
    /** Seconds the run clip takes at start speed (it speeds up with the run). */
    runCycle: 0.62,
  },

  /** How long the chaser stays close after a stumble. A second stumble meanwhile ends the run. */
  stumble: { chaserTime: 5.5 },

  spawn: {
    /** First obstacles this far ahead, so the start is calm. */
    firstRowAt: 55,
    /** Gap between obstacle rows at start speed and at max speed. */
    gapStart: 26,
    gapEnd: 15,
    /** Rows are spawned up to this far ahead and removed this far behind. */
    ahead: 170,
    behind: 25,
    /** Chances per lane for each row (after the first ~400 m moving trains appear). */
    trainChance: 0.34,
    lowChance: 0.18,
    highChance: 0.14,
    movingTrainChance: 0.16,
    movingTrainFrom: 400,
    movingTrainSpeed: 9,
    /** Train cars per train (min, max) and roof ramp chance. */
    cars: [2, 4] as [number, number],
    rampChance: 0.45,
    /** Track gets busier: chances scale up to this factor at max speed. */
    busyAtMax: 1.35,
  },

  coins: {
    pool: 180,
    spacing: 2.4,
    runLength: [5, 10] as [number, number],
    /** Chance that a row's free lane gets a coin line. */
    chance: 0.75,
    pickupRadius: 1.0,
    hoverHeight: 0.85,
  },

  powerups: {
    /** Chance per row that a power-up appears in a free lane. */
    chance: 0.07,
    /** Not before this distance, and at least this far apart. */
    from: 150,
    minGap: 220,
    durations: { magnet: 11, jetpack: 7, multiplier: 12 } as Record<"magnet" | "jetpack" | "multiplier", number>,
    magnetRadius: 10,
    jetpackHeight: 7.5,
  },

  board: {
    /** Seconds a hoverboard lasts once started (double tap or B). */
    duration: 30,
    /** Seconds of safety after the board breaks. */
    graceAfterBreak: 1.4,
  },

  score: {
    perMeter: 1,
    /** Base multiplier grows by one per completed mission set (saved). */
    maxBaseMultiplier: 30,
  },

  camera: {
    fov: 64,
    /** Behind and above the player. */
    offset: { x: 0, y: 3.9, z: 6.4 },
    /** Camera looks at this point ahead of the player. */
    lookAhead: 8,
    lookHeight: 1.4,
    /** Extra field of view at max speed and with the jetpack. */
    fovAtMax: 8,
    fovJetpack: 10,
    /** Portrait phones see less width: the camera backs up a little. */
    portraitPullback: 1.2,
    /** Extra field of view on portrait screens (times how narrow the screen is). */
    portraitFov: 18,
  },

  quality: {
    /** Pixel ratio caps (phones run at 1.5 for 60 fps). */
    maxPixelRatioTouch: 1.5,
    maxPixelRatioDesktop: 2,
  },
} as const;

export type PowerupKind = keyof typeof CONFIG.powerups.durations;

export const LANE_X = Array.from({ length: CONFIG.lanes }, (_, i) => (i - (CONFIG.lanes - 1) / 2) * CONFIG.laneWidth);
