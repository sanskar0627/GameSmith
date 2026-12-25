export type TelemetrySnapshot = { state?: string; score?: number; frames?: number; fps?: number; data?: Record<string, unknown> } | null;

export type Observation = {
  loaded: boolean;
  loadError?: string;
  pageErrors: string[];
  consoleErrors: string[];
  runtimeErrors: string[];
  failedRequests: string[];
  blockedRequests: string[];
  hasCanvas: boolean;
  rafFrames: number;
  frameMs: { median: number; p95: number } | null;
  screen: { mean: number; stddev: number; distinctColors: number } | null;
  idleDiff: number | null;
  inputDiff: number | null;
  inputsTried: string[];
  before: TelemetrySnapshot;
  after: TelemetrySnapshot;
  typecheck: { ok: boolean; errors: string[]; skipped?: string } | null;
  boot?: { state: string | null; overlayChars: number } | null;
  hudChars?: number | null;
  audioContexts?: number | null;
  softwareGL: boolean;
  phases?: Record<string, number>;
  timedOutDuring?: string | null;
};

export type CheckState = "pass" | "warn" | "fail" | "skip";

export type PlaytestCheck = { id: string; label: string; state: CheckState; detail?: string };

export type PlaytestReport = {
  verdict: "pass" | "warn" | "fail";
  checks: PlaytestCheck[];
  problems: string[];
};

const NOISE = [
  /favicon\.ico/i,
  /\[vite\] (connecting|connected)/i,
  /GPU stall due to ReadPixels/i,
  /WebGL: INVALID_ENUM: getParameter/i,
  /Automatic fallback to software WebGL/i,
  /AudioContext was not allowed to start/i,
  /The AudioContext was not allowed/i,
  /Failed to load resource: net::ERR_FAILED.*\/@vite\/client/i,
];

const unique = (list: string[]) => [...new Set(list.map((s) => s.trim()).filter(Boolean))];
const clip = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function analyze(o: Observation): PlaytestReport {
  const checks: PlaytestCheck[] = [];
  const problems: string[] = [];
  const add = (id: string, label: string, state: CheckState, detail?: string, problem?: string) => {
    checks.push({ id, label, state, detail: detail ? clip(detail, 240) : undefined });
    if (problem && (state === "fail" || state === "warn")) problems.push(problem);
  };

  if (!o.typecheck || o.typecheck.skipped) {
    add("types", "TypeScript compiles", "skip", o.typecheck?.skipped ?? "Not checked");
  } else if (o.typecheck.ok) {
    add("types", "TypeScript compiles", "pass");
  } else {
    const errs = o.typecheck.errors.slice(0, 8);
    add("types", "TypeScript compiles", "fail", `${o.typecheck.errors.length} error(s)`, `TypeScript errors:\n${errs.join("\n")}`);
  }

  if (!o.loaded) {
    add("load", "Game loads", "fail", o.loadError, `The game page did not load: ${o.loadError ?? "unknown error"}`);
    return finish(checks, problems);
  }
  if (o.timedOutDuring) {
    add("time", "Playtest finished", "skip", `Out of time during the ${o.timedOutDuring} step, so the later checks were skipped`);
  }
  const crashes = unique([...o.runtimeErrors, ...o.pageErrors]);
  const consoleErrors = unique(o.consoleErrors).filter((e) => !NOISE.some((re) => re.test(e)) && !crashes.some((c) => e.includes(c)));
  if (crashes.length) {
    add("errors", "No runtime errors", "fail", crashes[0], `Runtime error(s) in the browser:\n${crashes.slice(0, 4).map((c) => clip(c, 600)).join("\n")}`);
  } else if (consoleErrors.length) {
    add("errors", "No runtime errors", "fail", consoleErrors[0], `Console errors:\n${consoleErrors.slice(0, 4).map((c) => clip(c, 400)).join("\n")}`);
  } else {
    add("errors", "No runtime errors", "pass");
  }

  const failed = unique(o.failedRequests).filter((r) => !NOISE.some((re) => re.test(r)));
  if (failed.length) add("requests", "All files load", "fail", failed[0], `These requests failed (missing file or bad import path?):\n${failed.slice(0, 5).join("\n")}`);
  const blocked = unique(o.blockedRequests);
  if (blocked.length) {
    add("network", "No network use", "fail", blocked[0], `The game tried to load remote resources, which never works in GameSmith (no network). Make them in code instead:\n${blocked.slice(0, 5).join("\n")}`);
  }

  if (!o.hasCanvas) {
    add("canvas", "Draws to a canvas", "fail", "No <canvas> found", "No canvas element was found on the page. The game must create a WebGL canvas (createGame does).");
  } else if (!o.screen) {
    add("canvas", "Draws to a canvas", "skip", "No screenshot");
  } else if (o.screen.distinctColors < 6 || o.screen.stddev < 3) {
    add(
      "canvas",
      "Draws a visible scene",
      "fail",
      `Almost uniform frame (${o.screen.distinctColors} colours, contrast ${o.screen.stddev.toFixed(1)})`,
      "The screen is blank or a single colour after loading. Check that objects are inside the camera view, lights exist for lit materials, and the render call runs every frame.",
    );
  } else {
    add("canvas", "Draws a visible scene", "pass", `${o.screen.distinctColors} colours`);
  }

  if (o.rafFrames === 0) {
    add("loop", "Game loop runs", "fail", "No animation frames", "requestAnimationFrame never fired: the game loop is not running (call game.start()).");
  } else if (o.frameMs) {
    const fps = Math.round(1000 / Math.max(1, o.frameMs.median));
    const slow = o.frameMs.median > (o.softwareGL ? 200 : 34);
    const detail = `${fps} fps median, p95 ${Math.round(o.frameMs.p95)} ms${o.softwareGL ? " (software rendering)" : ""}`;
    add(
      "fps",
      "Smooth frame rate",
      slow ? "warn" : "pass",
      detail,
      slow ? `Frames are slow (${detail}). Reduce draw calls (InstancedMesh, merge static meshes), shadow map size, particle counts, or post-processing.` : undefined,
    );
  }

  if (o.boot) {
    const titled = o.boot.state === "title" || o.boot.overlayChars > 0;
    add("title", "Has a title screen", titled ? "pass" : "fail", titled ? undefined : "Nothing on screen before play starts", "There is no title screen: use GameFlow (title, controls, press any key to start) so players know what to do.");
  }
  if (o.hudChars !== undefined && o.hudChars !== null) {
    add("hud", "Shows a HUD", o.hudChars > 0 ? "pass" : "fail", o.hudChars > 0 ? undefined : "No text over the game while playing", "No HUD while playing: show score/progress/health with the kit Hud, styled to the art direction.");
  }
  if (o.audioContexts !== undefined && o.audioContexts !== null) {
    add("audio", "Plays sound", o.audioContexts > 0 ? "pass" : "fail", o.audioContexts > 0 ? undefined : "No audio after input", "The game makes no sound. Play kit sfx on every action (jump, hit, pickup, win, lose) and consider a Sequencer loop.");
  }

  if (o.inputsTried.length === 0 || o.inputDiff === null) {
    add("input", "Reacts to controls", "skip", "No controls to try");
  } else {
    const stateMoved = (o.before?.state ?? null) !== (o.after?.state ?? null) || (o.before?.score ?? 0) !== (o.after?.score ?? 0);
    const visual = o.inputDiff > Math.max(0.004, (o.idleDiff ?? 0) * 1.25 + 0.002);
    const stuckOnTitle = o.after?.state === "title";
    if (stuckOnTitle) {
      add("input", "Starts and reacts to controls", "fail", "Still on the title screen after input", "The title screen did not start the game on key press or click. GameFlow.update() must run every frame before input.endFrame().");
    } else if (visual || stateMoved) {
      add("input", "Reacts to controls", "pass", `${Math.round(o.inputDiff * 100)}% of the screen changed with ${o.inputsTried.slice(0, 4).join(", ")}`);
    } else {
      add(
        "input",
        "Reacts to controls",
        "warn",
        `Little change with ${o.inputsTried.slice(0, 4).join(", ")}`,
        `Holding ${o.inputsTried.slice(0, 4).join(", ")} barely changed the screen (${(o.inputDiff * 100).toFixed(1)}% vs ${((o.idleDiff ?? 0) * 100).toFixed(1)}% idle). Check input handling (Input.endFrame at the end of each frame, key codes like "KeyW"/"Space") and that the camera follows the player.`,
      );
    }
  }

  return finish(checks, problems);
}

function finish(checks: PlaytestCheck[], problems: string[]): PlaytestReport {
  const verdict = checks.some((c) => c.state === "fail") ? "fail" : checks.some((c) => c.state === "warn") ? "warn" : "pass";
  return { verdict, checks, problems };
}

export function keysForControl(label: string): string[] {
  const l = label.trim().toLowerCase();
  if (/^wasd$/.test(l)) return ["KeyW", "KeyD"];
  if (/arrow/.test(l) && !/(left|right|up|down)/.test(l)) return ["ArrowUp", "ArrowRight"];
  const table: Record<string, string> = {
    space: "Space",
    spacebar: "Space",
    enter: "Enter",
    shift: "ShiftLeft",
    ctrl: "ControlLeft",
    up: "ArrowUp",
    down: "ArrowDown",
    left: "ArrowLeft",
    right: "ArrowRight",
    "arrow up": "ArrowUp",
    "arrow down": "ArrowDown",
    "arrow left": "ArrowLeft",
    "arrow right": "ArrowRight",
    "up arrow": "ArrowUp",
    "down arrow": "ArrowDown",
    "left arrow": "ArrowLeft",
    "right arrow": "ArrowRight",
    esc: "Escape",
    escape: "Escape",
  };
  if (table[l]) return [table[l]];
  if (/^(mouse|click|left click|tap|drag|pointer|mouse move|aim)/.test(l)) return ["pointer"];
  if (/^[a-z]$/.test(l)) return [`Key${l.toUpperCase()}`];
  if (/^[0-9]$/.test(l)) return [`Digit${l}`];
  return [];
}

export function inputsFromControls(controls: { keys: string[]; action: string }[] | undefined): string[] {
  const skip = /(pause|restart|reset|mute|menu|quit|undo)/i;
  const out: string[] = [];
  for (const c of controls ?? []) {
    if (skip.test(c.action)) continue;
    for (const k of c.keys) for (const key of keysForControl(k)) if (!["Escape", "KeyP", "KeyR", "KeyM", "KeyZ"].includes(key)) out.push(key);
  }
  const opposite: Record<string, string> = { KeyA: "KeyD", ArrowLeft: "ArrowRight", KeyS: "KeyW", ArrowDown: "ArrowUp" };
  const unique = [...new Set(out)].filter((k) => !(opposite[k] && out.includes(opposite[k])));
  return unique.length ? unique.slice(0, 6) : ["KeyW", "KeyD", "ArrowUp", "Space", "pointer"];
}
