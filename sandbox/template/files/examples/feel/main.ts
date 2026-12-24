import { Color, CylinderGeometry, DirectionalLight, HemisphereLight, IcosahedronGeometry, Mesh, MeshStandardMaterial, OctahedronGeometry, Vector3 } from "three";

import {
  addSky,
  Bursts,
  CameraDirector,
  createRenderPipeline,
  FloatingText,
  FollowCamera,
  GameFlow,
  Hud,
  Input,
  juice,
  makeStripeTexture,
  rng,
  sfx,
  telemetry,
  tuneShadows,
  ui,
  UI_THEMES,
} from "../../src/kit";
import { exampleGame, showcaseLabel } from "../shared";

/**
 * Game feel and UI: an arena where a hero bops crystals. Title screen orbits
 * the arena, a rail flies in on start, hits shake, kick the FOV, slow time,
 * and pop floating numbers. Every screen uses the UI theme (?theme=arcade|glass|neon|storybook|minimal|candy).
 */
const params = new URLSearchParams(location.search);
const themeName = (params.get("theme") ?? "arcade") as keyof typeof UI_THEMES;
const game = exampleGame({ fov: 55 });
const key = new DirectionalLight("#fff1dc", 2.4);
game.scene.add(key, key.target, new HemisphereLight("#cbe2ff", "#5a3d6a", 0.5));
addSky(game, { elevation: 20, azimuth: 250, rayleigh: 2, clouds: 0.5, sunLight: key, envIntensity: 0.6 });
tuneShadows(key, game, { radius: 16 });
const look = createRenderPipeline(game, { grade: "vivid", bloom: { strength: 0.6 }, vignette: 0.35 });

const theme = ui.theme(themeName);
const input = new Input({ touch: { stick: true, buttons: ["action"] } });
const hud = new Hud(theme.hud);
const flow = new GameFlow(input, { title: "Crystal Bop", subtitle: "Smash every crystal before the clock runs out", controls: ["WASD or stick to move", "Space to bop"], theme: theme.flow, autoStart: params.has("play") || params.has("menu") });
const coins = ui.chip("gem", 0);
const hearts = ui.chip("heart", 3);
const clock = ui.chip("timer", "60", { corner: "right" });
const combo = hud.bar("combo", undefined, 160, "right");
const pops = new FloatingText(game.camera);
const bursts = new Bursts(game.scene, new Color("#ffe27a"), 300);

// Arena.
const arena = new Mesh(new CylinderGeometry(12, 12.4, 0.6, 64), new MeshStandardMaterial({ map: makeStripeTexture("#f6d6ff", "#e8c2f7", 24, 1), roughness: 0.7 }));
arena.position.y = -0.3;
arena.receiveShadow = true;
game.scene.add(arena);
const hero = new Mesh(new IcosahedronGeometry(0.6, 1), new MeshStandardMaterial({ color: "#ff5d8f", roughness: 0.35, flatShading: true }));
hero.castShadow = true;
hero.position.y = 0.6;
game.scene.add(hero);
const crystalGeo = new OctahedronGeometry(0.55, 0);
const rand = rng(11);
const crystals = Array.from({ length: 9 }, (_, i) => {
  const m = new Mesh(crystalGeo, new MeshStandardMaterial({ color: ["#5ff7ff", "#ffe27a", "#9dff6a"][i % 3], emissive: ["#1aa6c0", "#c08a10", "#3a9a20"][i % 3], emissiveIntensity: 0.8, roughness: 0.2, flatShading: true }));
  m.castShadow = true;
  game.scene.add(m);
  return m;
});
const place = (m: Mesh) => m.position.set((rand() - 0.5) * 18, 0.9, (rand() - 0.5) * 18);
crystals.forEach(place);
crystals[0]!.position.set(1.6, 0.9, 0.4); // first bop comes quickly

const rig = new FollowCamera(game.camera, hero, { offset: new Vector3(0, 9, 11), damping: 5 });
const director = new CameraDirector(game, { follow: rig });
director.orbit(new Vector3(0, 0, 0), { radius: 16, height: 7, speed: 0.18, blend: 0 });
let score = 0;
let streak = 0;
let time = 60;
flow.on("start", () => {
  score = 0;
  time = 60;
  coins.set(0);
  director.rail([new Vector3(16, 9, 16), new Vector3(10, 6, 14), new Vector3(0, 9, 11)], { seconds: 1.6, lookAt: hero, onDone: () => director.follow(0.4) });
});

// Demo bot when nobody plays: walks to the nearest crystal and bops it.
const demo = !params.has("manual");
const target = new Vector3();
let simTime = 0;
let lastTheme = 0;
const themeOrder = Object.keys(UI_THEMES) as (keyof typeof UI_THEMES)[];
game.onUpdate((rawDt) => {
  const dt = juice.update(rawDt);
  simTime += rawDt;
  flow.update();
  if (flow.state === "title" && demo && simTime > 2.5 && params.has("autoplay")) flow.start();
  if (flow.state === "playing") {
    time = Math.max(0, time - dt);
    clock.set(Math.ceil(time).toString());
    const stick = input.stick();
    let mx = stick.x;
    let mz = -stick.y;
    let nearest = crystals[0]!;
    for (const c of crystals) if (c.position.distanceToSquared(hero.position) < nearest.position.distanceToSquared(hero.position)) nearest = c;
    if (demo && stick.lengthSq() < 0.01) {
      target.copy(nearest.position).sub(hero.position).setY(0);
      const d = target.length();
      mx = target.x / Math.max(d, 1e-3);
      mz = target.z / Math.max(d, 1e-3);
    }
    hero.position.x += mx * 7 * dt;
    hero.position.z += mz * 7 * dt;
    hero.rotation.x += mz * dt * 6;
    hero.rotation.z -= mx * dt * 6;
    if (nearest.position.distanceTo(hero.position) < 1.3 || (input.pressed("action") && nearest.position.distanceTo(hero.position) < 2)) {
      streak++;
      const crit = streak % 4 === 0;
      const points = crit ? 250 : 50 + streak * 5;
      score += points;
      coins.set(score);
      pops.pop(crit ? `CRIT +${points}` : `+${points}`, nearest.position, { crit });
      bursts.emit(nearest.position, crit ? 40 : 18, crit ? 7 : 4);
      juice.squash(hero, 0.35);
      director.shake(crit ? 0.7 : 0.3);
      director.kick(crit ? 10 : 4);
      if (crit) {
        director.slowMo(0.25, 0.35);
        look.setGrade({ saturation: 1.6, exposure: 1.25 });
        juice.tween(0.5, (k) => look.setGrade({ saturation: 1.6 - 0.3 * k, exposure: 1.25 - 0.25 * k }));
        hud.toast("Crystal crush!");
        sfx.powerup();
      } else sfx.coin(streak);
      place(nearest);
      juice.popIn(nearest);
    }
    combo.set((streak % 4) / 4);
    if (time <= 0) flow.win(`Score ${score}`);
  }
  for (const [i, c] of crystals.entries()) {
    c.rotation.y += rawDt * 1.4;
    c.position.y = 0.9 + Math.sin(simTime * 2 + i) * 0.15;
  }
  bursts.update(dt);
  director.update(rawDt);
  pops.update(rawDt);
  // ?cycle shows every UI theme in turn.
  if (params.has("cycle") && simTime - lastTheme > 4) {
    lastTheme = simTime;
    ui.theme(themeOrder[(themeOrder.indexOf(themeName) + Math.floor(simTime / 4)) % themeOrder.length]!);
  }
  const tm = telemetry();
  tm.data.mode = director.mode;
  tm.data.timeScale = Math.round(game.timeScale * 100) / 100;
  input.endFrame();
});

if (params.has("menu"))
  ui.menu({
    title: "Paused",
    subtitle: "Take a breath. The crystals will wait.",
    items: [
      { label: "Resume", icon: "play", hint: "Esc", onSelect: () => {} },
      { label: "Restart", icon: "restart", hint: "R", onSelect: () => {} },
      { label: "Settings", icon: "settings", ghost: true, onSelect: () => {} },
      { label: "Quit to title", icon: "home", ghost: true, onSelect: () => {} },
    ],
    footer: "ARROWS TO CHOOSE · ENTER TO SELECT",
  });
void hearts;
showcaseLabel(game, `Feel + UI (${themeName})`, () => [`camera ${director.mode} · time x${game.timeScale.toFixed(2)}`]);
game.start();
