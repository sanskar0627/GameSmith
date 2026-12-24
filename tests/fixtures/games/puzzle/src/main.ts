/**
 * Crate Courier: push every crate onto a pad. Three hand-made levels, undo with Z.
 */
import { Color, DirectionalLight, HemisphereLight, Vector3 } from "three";

import { Board, LEVELS } from "./game/board";
import { T } from "./game/tunables";
import { BoardView } from "./game/view";
import { Bursts, createGame, frameArea, GameFlow, Hud, Input, juice, sfx } from "./kit";

const game = createGame({ background: T.colors.sky, fov: 40 });
game.scene.add(new HemisphereLight("#ffffff", "#5aa05a", 1.1));
const sun = new DirectionalLight("#ffffff", 2.2);
sun.position.set(4, 10, 6);
game.scene.add(sun);

const input = new Input({ touch: { stick: true, buttons: ["undo"] } });
input.bind("undo", ["KeyZ", "Backspace"]);
const hud = new Hud({ font: "'Arial Black', system-ui", color: "#ffcc00", shadow: "0 3px 0 #1b1b2f", accent: "#ff4d4d" });
const levelStat = hud.stat("level", "Level", 1);
const moveStat = hud.stat("score", "Moves", 0, "right");
const flow = new GameFlow(input, {
  title: "Crate Courier",
  subtitle: "Push every crate onto a white pad.",
  controls: ["Arrows / WASD: walk and push", "Z: undo · R: restart level"],
  theme: { font: "'Arial Black', system-ui", color: "#ffcc00", accent: "#ffffff", panel: "rgba(27,27,47,.8)" },
  restartInPlay: false,
});

const view = new BoardView(game.scene);
const confetti = new Bursts(game.scene, new Color("#ffcc00"));
let level = 0;
let board = new Board(LEVELS[0]!);
let solvedTimer = 0;
let cooldown = 0;

function load(n: number) {
  level = n;
  board = new Board(LEVELS[n]!);
  view.build(board);
  levelStat.set(n + 1);
  moveStat.set(0);
  frameArea(game.camera, new Vector3((board.width - 1) / 2, 0, (board.height - 1) / 2), Math.max(board.width, board.height) + 1, new Vector3(0, 1.4, 1));
}

flow.on("start", () => load(0));
load(0);

game.onUpdate((raw, t) => {
  flow.update();
  const dt = juice.update(raw, game.camera);
  view.root.rotation.z = Math.sin(t * 0.6) * T.feel.boardSway;
  if (flow.state === "playing") {
    cooldown -= dt;
    if (solvedTimer > 0) {
      solvedTimer -= dt;
      if (solvedTimer <= 0) {
        if (level + 1 < LEVELS.length) {
          load(level + 1);
          hud.toast(`Level ${level + 1}`);
        } else {
          sfx.win();
          flow.win(`All ${LEVELS.length} deliveries done.`);
        }
      }
    } else {
      const stick = input.stick();
      const swipe = input.swiped();
      let dx = 0;
      let dy = 0;
      if (input.pressed("left") || swipe === "left") dx = -1;
      else if (input.pressed("right") || swipe === "right") dx = 1;
      else if (input.pressed("up") || swipe === "up") dy = -1;
      else if (input.pressed("down") || swipe === "down") dy = 1;
      else if (cooldown <= 0 && stick.length() > 0.6) {
        // Holding a direction repeats moves.
        if (Math.abs(stick.x) > Math.abs(stick.y)) dx = Math.sign(stick.x);
        else dy = -Math.sign(stick.y);
      }
      if (dx || dy) {
        cooldown = T.feel.repeatDelay;
        view.face(dx, dy);
        const res = board.move({ dx, dy });
        if (res.moved) {
          view.sync(board);
          moveStat.set(board.moves);
          if (res.pushed !== null && board.onPad(res.pushed)) sfx.coin(board.moves);
          else sfx.click();
          if (board.solved()) {
            solvedTimer = T.feel.levelPause;
            confetti.emit(view.courierMesh.position.clone().setY(1), 120, 6);
            sfx.powerup();
            hud.toast("Delivered!");
          }
        } else {
          view.bump(dx, dy);
          juice.shake(0.08);
          sfx.land();
        }
      }
      if (input.pressed("undo") && board.undo()) {
        view.sync(board);
        moveStat.set(board.moves);
        sfx.click();
      }
      if (input.pressed("restart")) load(level);
    }
  }
  confetti.update(dt);
  input.endFrame();
});
game.start();
