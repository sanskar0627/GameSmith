/**
 * Sky Garden: hop across floating pastel islands, grab every crystal, light the beacon.
 */
import { Vector3 } from "three";

import { Level } from "./game/level";
import { Player } from "./game/player";
import { T } from "./game/tunables";
import { addLightingRig, Bursts, createGame, FollowCamera, GameFlow, Hud, Input, juice, paletteFrom, sfx } from "./kit";

const palette = paletteFrom(T.colors);
const game = createGame({ background: T.colors.sky });
addLightingRig(game.scene, palette);

const input = new Input({ touch: { stick: true, buttons: ["jump"] } });
input.bind("jump", ["Space", "KeyW", "ArrowUp"], { gamepad: [0] });
const hud = new Hud({ font: "'Trebuchet MS', system-ui, sans-serif", color: "#4a3556", shadow: "none", panel: "rgba(255,255,255,.75)", accent: "#ff6f91" });
const crystals = hud.stat("score", "Crystals", "0/5");
const timer = hud.stat("time", "Time", "0.0", "right");
const flow = new GameFlow(input, {
  title: "Sky Garden",
  subtitle: "Grab all five crystals, then light the beacon.",
  controls: ["WASD / arrows: move", "Space: jump (hold for higher)"],
  theme: { font: "'Trebuchet MS', system-ui", color: "#4a3556", accent: "#ff6f91", panel: "rgba(255,255,255,.8)" },
});

const level = new Level(game.scene, palette);
const player = new Player(game.scene, palette, level.spawn);
const rig = new FollowCamera(game.camera, player.mesh, { offset: new Vector3(0, 4.5, 8), lookAhead: 0.15 });
const bursts = new Bursts(game.scene, palette.glow);
let got = 0;
let elapsed = 0;

flow.on("start", () => {
  got = 0;
  elapsed = 0;
  crystals.set("0/5");
  for (const c of level.crystals) c.visible = true;
  player.respawn(level.spawn);
  rig.snap();
  hud.controls(["WASD move", "Space jump"]);
});

game.onUpdate((raw, t) => {
  flow.update();
  const dt = juice.update(raw);
  const moved = level.update(t);
  if (flow.state === "playing") {
    elapsed += dt;
    timer.set(elapsed.toFixed(1));
    const body = player.body;
    body.speed = T.player.speed;
    body.jumpSpeed = T.player.jumpSpeed;
    body.gravity = T.player.gravity;
    body.move(input.stick(), dt);
    if (input.pressed("jump")) {
      body.jump();
      if (body.grounded) sfx.jump();
    }
    if (input.released("jump")) body.cutJump();
    // Ride moving platforms.
    const carry = body.ground ? moved.get(body.ground) : undefined;
    if (carry) {
      body.position.x += carry.x;
      body.position.z += carry.z;
    }
    body.step(dt, level.boxes);
    if (body.position.y < T.world.fallLimit) {
      sfx.hit();
      juice.shake(0.4);
      player.respawn(level.spawn);
      rig.snap();
    }
    for (const c of level.crystals) {
      if (c.visible && c.position.distanceTo(player.mesh.position) < T.world.pickupRadius) {
        c.visible = false;
        got++;
        crystals.set(`${got}/5`);
        bursts.emit(c.position, 40, 4);
        sfx.coin(got);
        hud.toast(got === 5 ? "Beacon unlocked!" : `${got}/5`);
      }
    }
    if (got === 5 && level.goal.position.distanceTo(player.mesh.position) < 2) {
      bursts.emit(level.goal.position.clone().setY(level.goal.position.y + 3), 120, 7);
      sfx.win();
      flow.win(`Beacon lit in ${elapsed.toFixed(1)} s`);
    }
  }
  player.sync(dt);
  bursts.update(dt);
  rig.update(raw);
  input.endFrame();
});
game.start();
