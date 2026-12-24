import { IcosahedronGeometry, Mesh, MeshStandardMaterial, PlaneGeometry, Vector3 } from "three";

import { addLightingRig, Bursts, createGame, FollowCamera, GameFlow, Hud, Input, juice, PRESETS, sfx } from "./kit";

/**
 * Starter scene: roll the gem around and touch the others. The agent
 * replaces this with the real game; the kit in ./kit stays available.
 */
const palette = PRESETS.sunsetIslands;
const game = createGame();
addLightingRig(game.scene, palette);

const input = new Input({ touch: { stick: true } });
const hud = new Hud();
const score = hud.stat("score", "Gems", 0);
const flow = new GameFlow(input, { title: "Gem Garden", subtitle: "Touch every gem", controls: ["WASD or arrows to move"] });

const ground = new Mesh(new PlaneGeometry(40, 40), new MeshStandardMaterial({ color: palette.ground, roughness: 0.9 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
game.scene.add(ground);

const player = new Mesh(new IcosahedronGeometry(0.7, 1), new MeshStandardMaterial({ color: palette.primary, flatShading: true }));
player.castShadow = true;
game.scene.add(player);
const rig = new FollowCamera(game.camera, player, { offset: new Vector3(0, 7, 9) });

const gemGeometry = new IcosahedronGeometry(0.45, 0);
const gemMaterial = new MeshStandardMaterial({ color: palette.accent, emissive: palette.accent, emissiveIntensity: 0.4, flatShading: true });
const gems: Mesh[] = [];
const bursts = new Bursts(game.scene, palette.glow);
let collected = 0;

function reset() {
  for (const gem of gems) game.scene.remove(gem);
  gems.length = 0;
  for (let i = 0; i < 8; i++) {
    const gem = new Mesh(gemGeometry, gemMaterial);
    const a = (i / 8) * Math.PI * 2;
    gem.position.set(Math.cos(a) * 7, 0.8, Math.sin(a) * 7);
    game.scene.add(gem);
    juice.popIn(gem, 0.4 + i * 0.05);
    gems.push(gem);
  }
  player.position.set(0, 0.7, 0);
  collected = 0;
  score.set(0);
  rig.snap();
}
flow.on("start", reset);
reset();

const move = new Vector3();
game.onUpdate((raw, t) => {
  flow.update();
  const dt = juice.update(raw);
  if (flow.state === "playing") {
    const stick = input.stick();
    move.set(stick.x, 0, -stick.y).multiplyScalar(8 * dt);
    player.position.add(move);
    player.rotation.x -= move.z;
    player.rotation.z -= move.x;
    for (let i = gems.length - 1; i >= 0; i--) {
      const gem = gems[i]!;
      if (gem.position.distanceTo(player.position) < 1.1) {
        bursts.emit(gem.position, 40);
        game.scene.remove(gem);
        gems.splice(i, 1);
        score.set(++collected);
        sfx.coin(collected);
        juice.squash(player, 0.3);
        if (gems.length === 0) {
          sfx.win();
          flow.win(`All ${collected} gems in the bag.`);
        }
      }
    }
  }
  gems.forEach((gem, i) => {
    gem.rotation.y += raw * 1.5;
    gem.position.y = 0.8 + Math.sin(t * 2 + i) * 0.2;
  });
  bursts.update(dt);
  rig.update(raw);
  input.endFrame();
});
game.start();
