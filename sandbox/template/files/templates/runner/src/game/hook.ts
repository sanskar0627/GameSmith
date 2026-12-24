import type { PerspectiveCamera, Scene, Vector3 } from "three";

import type { Coins } from "./coins";
import type { PowerupKind } from "./config";
import type { Fx } from "./fx";
import type { Obstacles } from "./obstacles";
import type { Player } from "./player";
import type { Sound } from "./sound";
import type { Ui } from "./ui";
import type { World } from "./world";

/**
 * The hook: THIS game's signature idea (a weather effect, a special
 * obstacle, a combo meter, a shield, a gravity flip...). Write it here and
 * nowhere else: main.ts already calls every function below at the right
 * moment, so a hook never needs edits to main.ts. Replace this whole file
 * with write_file. Everything you need comes in through `ctx`; add new
 * meshes to ctx.scene (instance or pool anything repeated).
 */

export type HookContext = {
  scene: Scene;
  camera: PerspectiveCamera;
  player: Player;
  obstacles: Obstacles;
  coins: Coins;
  fx: Fx;
  sound: Sound;
  ui: Ui;
  world: World;
  /** Current run speed in m/s, and an override (clamped to CONFIG.speed.max by the run). */
  speed(): number;
  setSpeed(metersPerSecond: number): void;
  /** Adds points to the run's score (multipliers apply). */
  addScore(points: number): void;
  /** Seconds since the run started. */
  runTime(): number;
  /** Meters run since the start. */
  distance(): number;
  rand(): number;
};

export type Hook = {
  /** A run starts (also after a restart): reset your state here. */
  start?(): void;
  /** Every frame while playing. */
  update?(dt: number): void;
  /** A coin was collected at `at`. */
  coin?(at: Vector3): void;
  /** A power-up was picked up. */
  powerup?(kind: PowerupKind, at: Vector3): void;
  /** The player is about to lose the run. Return true to save them (shield, phase-through...). */
  crash?(reason: string): boolean;
  /** The run ended with this score. */
  end?(score: number): void;
  /** Back to the title screen: hide anything run-only. */
  home?(): void;
};

export function createHook(ctx: HookContext): Hook {
  void ctx;
  return {};
}
