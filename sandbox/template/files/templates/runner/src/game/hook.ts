import type { PerspectiveCamera, Scene, Vector3 } from "three";

import type { Coins } from "./coins";
import type { PowerupKind } from "./config";
import type { Fx } from "./fx";
import type { Obstacles } from "./obstacles";
import type { Player } from "./player";
import type { Sound } from "./sound";
import type { Ui } from "./ui";
import type { World } from "./world";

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
  speed(): number;
  setSpeed(metersPerSecond: number): void;
  addScore(points: number): void;
  runTime(): number;
  distance(): number;
  rand(): number;
};

export type Hook = {
  start?(): void;
  update?(dt: number): void;
  coin?(at: Vector3): void;
  powerup?(kind: PowerupKind, at: Vector3): void;
  crash?(reason: string): boolean;
  end?(score: number): void;
  home?(): void;
};

export function createHook(ctx: HookContext): Hook {
  void ctx;
  return {};
}
