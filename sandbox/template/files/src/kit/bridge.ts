import { Box3, Box3Helper, Color, Light, Mesh, Object3D, Raycaster, Vector2, Vector3, type Camera, type Material, type Scene } from "three";

import { duplicateObject, firstColor, objectKey, recolorObject, scaleObject, selectable } from "./objects";
import { notifyTune } from "./tunables";

export type InspectTarget = {
  scene: Scene;
  camera: Camera;
  canvas: HTMLCanvasElement;
  setPaused(paused: boolean): boolean;
};

const MAX_MESSAGE_CHARS = 64_000;
const FILE_PATTERN = /^src\/(?!kit\/)[A-Za-z0-9_\-/.]+\.ts$/;
const SAFE_SEGMENT = /^[A-Za-z0-9_$]{1,64}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const HIGHLIGHT = "#e4663a";
const gameModules = import.meta.glob<Record<string, unknown>>(["/src/**/*.ts", "!/src/kit/**"]);

let installed = false;
let target: InspectTarget | null = null;
let inspecting = false;
let wasPaused = false;
let hovered: Object3D | null = null;
let selected: Object3D | null = null;
let hoverBox: Box3Helper | null = null;
let selectBox: Box3Helper | null = null;
let label: HTMLDivElement | null = null;
let dimStyle: HTMLStyleElement | null = null;

function dimOverlays(on: boolean) {
  if (!dimStyle) {
    dimStyle = document.createElement("style");
    dimStyle.textContent = "body > *:not(canvas):not([data-gs-label]) { opacity: .28 !important; transition: opacity .2s; }";
  }
  if (on) document.head.appendChild(dimStyle);
  else dimStyle.remove();
}
const raycaster = new Raycaster();
const pointer = new Vector2();

function post(type: string, extra: Record<string, unknown> = {}) {
  try {
    parent.postMessage({ type, ...extra }, "*");
  } catch {
    return;
  }
}

function safeSegments(path: unknown): string[] | null {
  if (!Array.isArray(path) || path.length < 1 || path.length > 12) return null;
  const segments = path.map(String);
  if (segments.some((s) => !SAFE_SEGMENT.test(s) || s === "__proto__" || s === "constructor" || s === "prototype")) return null;
  return segments;
}

function colorOf(value: unknown): Color | null {
  return typeof value === "string" && HEX.test(value) ? new Color(value) : typeof value === "number" ? new Color(value) : null;
}

function recolorScene(from: Color, to: Color) {
  const scene = target?.scene;
  if (!scene) return;
  const same = (c: Color | undefined | null) => Boolean(c && Math.abs(c.r - from.r) + Math.abs(c.g - from.g) + Math.abs(c.b - from.b) < 0.004);
  if ((scene.background as Color | null)?.isColor && same(scene.background as Color)) (scene.background as Color).copy(to);
  if (scene.fog && same(scene.fog.color)) scene.fog.color.copy(to);
  scene.traverse((o) => {
    const light = o as Light;
    if (light.isLight && same(light.color)) light.color.copy(to);
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const m = material as Material & { color?: Color; emissive?: Color; uniforms?: Record<string, { value: unknown }> };
      if (same(m.color)) m.color!.copy(to);
      if (same(m.emissive)) m.emissive!.copy(to);
      for (const uniform of Object.values(m.uniforms ?? {})) {
        const value = uniform?.value as Color | undefined;
        if (value?.isColor && same(value)) value.copy(to);
      }
    }
  });
}

async function tune(data: Record<string, unknown>) {
  const file = typeof data.file === "string" && FILE_PATTERN.test(data.file) && !data.file.includes("..") ? data.file : null;
  const path = safeSegments(data.livePath);
  if (!file || !path) return;
  const load = gameModules[`/${file}`];
  if (!load) return;
  const exports = await load();
  let holder: unknown = exports[path[0]!];
  for (const segment of path.slice(1, -1)) {
    if (typeof holder !== "object" || holder === null) return;
    holder = (holder as Record<string, unknown>)[segment];
  }
  if (typeof holder !== "object" || holder === null) return;
  const key = path.length === 1 ? null : path[path.length - 1]!;
  if (!key || !Object.prototype.hasOwnProperty.call(holder, key)) return;
  const record = holder as Record<string, unknown>;
  const previous = record[key];
  let next = data.value;
  if (typeof previous === "number" && typeof next === "string" && HEX.test(next)) next = parseInt(next.slice(1), 16);
  if (typeof previous !== typeof next && !(Array.isArray(previous) && Array.isArray(next))) return;
  if (Array.isArray(previous) && Array.isArray(next)) {
    next.forEach((value, i) => {
      const from = colorOf(previous[i]);
      const to = colorOf(value);
      if (from && to) recolorScene(from, to);
    });
    previous.splice(0, previous.length, ...next);
  } else {
    const from = colorOf(previous);
    const to = colorOf(next);
    if (from && to && (typeof previous === "string" || data.kind === "color")) recolorScene(from, to);
    record[key] = next;
  }
  notifyTune(path, next);
}

function makeBox(color: string, opacity: number): Box3Helper {
  const helper = new Box3Helper(new Box3(), new Color(color));
  helper.userData.gsHelper = true;
  helper.renderOrder = 999;
  const material = helper.material as Material;
  material.depthTest = false;
  material.transparent = true;
  material.opacity = opacity;
  return helper;
}

function frameBox(helper: Box3Helper | null, object: Object3D | null) {
  if (!helper || !target) return;
  if (!object || !object.parent) {
    helper.visible = false;
    return;
  }
  helper.box.setFromObject(object);
  helper.visible = !helper.box.isEmpty();
  if (helper.parent !== target.scene) target.scene.add(helper);
}

function showLabel(text: string | null, x = 0, y = 0) {
  if (!text) {
    if (label) label.style.display = "none";
    return;
  }
  if (!label) {
    label = document.createElement("div");
    label.dataset.gsLabel = "";
    label.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;padding:3px 7px;border-radius:5px;background:rgba(20,14,10,.88);color:#fff;font:600 12px/1.3 ui-sans-serif,system-ui,sans-serif;border:1px solid " +
      HIGHLIGHT +
      ";white-space:nowrap;transform:translate(10px,10px)";
    document.body.appendChild(label);
  }
  label.textContent = text;
  label.style.left = `${x}px`;
  label.style.top = `${y}px`;
  label.style.display = "block";
}

function pick(clientX: number, clientY: number): Object3D | null {
  if (!target) return null;
  const rect = target.canvas.getBoundingClientRect();
  pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, target.camera);
  const hits = raycaster.intersectObjects(target.scene.children, true);
  for (const hit of hits) {
    let visible = true;
    for (let o: Object3D | null = hit.object; o; o = o.parent) {
      if (!o.visible || o.userData.gsHelper) {
        visible = false;
        break;
      }
    }
    if (visible) return selectable(hit.object);
  }
  return null;
}

function sameKind(object: Object3D): Object3D[] {
  const key = objectKey(object);
  if (!key || !target) return [object];
  const out: Object3D[] = [];
  target.scene.traverse((o) => {
    if (objectKey(o) === key && o.visible && !o.userData.gsHelper) out.push(o);
  });
  return out.length ? out : [object];
}

const isInstanced = (object: Object3D) => Boolean((object as Mesh & { isInstancedMesh?: boolean }).isInstancedMesh);

function kindOf(object: Object3D): string {
  if (isInstanced(object)) return "Instanced mesh";
  if (object.userData.gsAsset) return "Model";
  if ((object as Mesh).isMesh) return "Mesh";
  if ((object as Light).isLight) return "Light";
  return "Group";
}

const round = (n: number) => Math.round(n * 100) / 100;

function describe(object: Object3D) {
  const world = object.getWorldPosition(new Vector3());
  return {
    id: object.id,
    name: objectKey(object) ?? kindOf(object),
    named: objectKey(object) !== null,
    type: kindOf(object),
    count: sameKind(object).length,
    asset: typeof object.userData.gsAsset === "string" ? object.userData.gsAsset : undefined,
    file: typeof object.userData.gsSource === "string" ? object.userData.gsSource : undefined,
    position: [round(world.x), round(world.y), round(world.z)],
    scale: [round(object.scale.x), round(object.scale.y), round(object.scale.z)],
    color: firstColor(object),
  };
}

function swallow(event: Event) {
  event.stopImmediatePropagation();
  if (event.cancelable) event.preventDefault();
}

function onPointerMove(event: PointerEvent) {
  if (!inspecting) return;
  swallow(event);
  hovered = pick(event.clientX, event.clientY);
  frameBox(hoverBox, hovered && hovered !== selected ? hovered : null);
  showLabel(hovered ? (objectKey(hovered) ?? kindOf(hovered)) : null, event.clientX, event.clientY);
}

function onPointerDown(event: PointerEvent) {
  if (!inspecting) return;
  swallow(event);
  select(pick(event.clientX, event.clientY));
}

function select(object: Object3D | null) {
  selected = object;
  frameBox(selectBox, selected);
  frameBox(hoverBox, null);
  post("gamesmith:select", { object: selected ? describe(selected) : null });
}

const blocked = ["pointerup", "click", "mousedown", "mouseup", "touchstart", "touchend", "touchmove", "wheel", "contextmenu"] as const;

function setInspecting(on: boolean) {
  if (!target || on === inspecting) return;
  inspecting = on;
  if (on) {
    wasPaused = target.setPaused(true);
    hoverBox ??= makeBox(HIGHLIGHT, 0.7);
    selectBox ??= makeBox("#ffffff", 1);
    target.canvas.style.cursor = "crosshair";
    dimOverlays(true);
  } else {
    target.setPaused(wasPaused);
    frameBox(hoverBox, null);
    frameBox(selectBox, null);
    showLabel(null);
    selected = null;
    hovered = null;
    target.canvas.style.cursor = "";
    dimOverlays(false);
  }
}

function objectOp(data: Record<string, unknown>) {
  if (!selected || !target || data.id !== selected.id) return;
  const all = sameKind(selected);
  const op = data.op;
  let copy: [number, number, number] | undefined;
  if ((op === "scale" || op === "duplicate") && isInstanced(selected)) return;
  if (op === "scale" && typeof data.value === "number" && data.value > 0.1 && data.value < 10) {
    for (const o of all) scaleObject(o, data.value);
  } else if (op === "color" && typeof data.value === "string" && HEX.test(data.value)) {
    for (const o of all) recolorObject(o, data.value);
  } else if (op === "hide") {
    for (const o of all) o.visible = false;
    post("gamesmith:object", { op, name: objectKey(selected) });
    select(null);
    return;
  } else if (op === "duplicate") {
    const made = duplicateObject(selected);
    if (made) copy = [round(made.position.x), round(made.position.y), round(made.position.z)];
  } else return;
  frameBox(selectBox, selected);
  post("gamesmith:object", { op, name: objectKey(selected), value: data.value, copy });
  post("gamesmith:select", { object: describe(selected) });
}

function onMessage(event: MessageEvent) {
  if (event.source !== parent || parent === window) return;
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object" || typeof data.type !== "string" || !data.type.startsWith("gamesmith:")) return;
  try {
    if (JSON.stringify(data).length > MAX_MESSAGE_CHARS) return;
  } catch {
    return;
  }
  if (data.type === "gamesmith:tune") void tune(data).catch((error) => console.warn("GameSmith tune failed", error));
  else if (data.type === "gamesmith:inspect") setInspecting(data.on === true);
  else if (data.type === "gamesmith:object") objectOp(data);
  else if (data.type === "gamesmith:deselect") select(null);
  else if (data.type === "gamesmith:ping") post("gamesmith:bridge", { inspect: Boolean(target) });
}

export function installBridge() {
  if (installed || typeof window === "undefined" || window.parent === window) return;
  installed = true;
  addEventListener("message", onMessage);
  addEventListener("pointermove", onPointerMove, { capture: true });
  addEventListener("pointerdown", onPointerDown, { capture: true });
  for (const type of blocked) addEventListener(type, (e) => inspecting && swallow(e), { capture: true, passive: false });
  addEventListener("keydown", (e) => {
    if (!inspecting) return;
    swallow(e);
    if (e.key === "Escape") post("gamesmith:inspect-exit");
  }, { capture: true });
  post("gamesmith:bridge", { inspect: Boolean(target) });
}

export function attachInspector(next: InspectTarget) {
  target = next;
  installBridge();
  post("gamesmith:bridge", { inspect: true });
}
