#!/usr/bin/env node
// Renders a 128px preview PNG of every model in the asset library with
// headless Chrome + three.js (the same three the sandbox ships), so the
// manifest's `thumb` paths exist. Run after build.mjs.
//
//   node scripts/assets/thumbs.mjs [--chrome /usr/bin/google-chrome] [--only <id prefix>]
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const CHROME = opt("chrome", process.env.CHROME ?? "/usr/bin/google-chrome");
const ONLY = opt("only", "");
const LIB = path.join(repo, "sandbox/template/assets/library");
const THREE = path.join(repo, "sandbox/template/files/node_modules/three");
if (!existsSync(THREE)) throw new Error("run `npm --prefix sandbox/template/files ci` first (three is needed to render)");

const manifest = JSON.parse(readFileSync(path.join(LIB, "manifest.json"), "utf8"));
const todo = manifest.assets.filter((a) => a.id.startsWith(ONLY));

const PAGE = `<!doctype html><html><body style="margin:0;background:transparent">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
const S = 256;
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(S, S);
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const small = Object.assign(document.createElement("canvas"), { width: 128, height: 128 });
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f74, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(3, 5, 4); scene.add(sun);
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
window.render = async (file, clip) => {
  const gltf = await loader.loadAsync("/lib/" + file);
  const root = gltf.scene;
  // Pose animated models in their idle clip rather than the bind pose.
  if (gltf.animations.length) {
    const pick = gltf.animations.find((a) => /idle/i.test(a.name)) ?? gltf.animations.find((a) => !/static/i.test(a.name)) ?? gltf.animations[0];
    const mixer = new THREE.AnimationMixer(root);
    mixer.clipAction(pick).play();
    mixer.update(0.15);
  }
  scene.add(root);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 0.001);
  const dir = new THREE.Vector3(1, 0.75, 1.25).normalize();
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.8;
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.near = dist / 100; camera.far = dist * 10; camera.updateProjectionMatrix();
  camera.lookAt(center);
  renderer.render(scene, camera);
  // Rendered at 256 for antialiasing, stored at 128.
  small.getContext("2d").clearRect(0, 0, 128, 128);
  small.getContext("2d").drawImage(renderer.domElement, 0, 0, 128, 128);
  const url = small.toDataURL("image/png");
  scene.remove(root);
  root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  return url;
};
window.ready = true;
</script></body></html>`;

const server = createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (url === "/") {
    res.setHeader("content-type", "text/html");
    return res.end(PAGE);
  }
  let file = null;
  if (url.startsWith("/three/")) file = path.join(THREE, url.slice(7));
  else if (url.startsWith("/lib/")) file = path.join(LIB, url.slice(5));
  if (!file || !file.startsWith(THREE) && !file.startsWith(LIB) || !existsSync(file) || !statSync(file).isFile()) {
    res.statusCode = 404;
    return res.end();
  }
  res.setHeader("content-type", file.endsWith(".js") ? "text/javascript" : "application/octet-stream");
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const browser = await chromium.launch({ executablePath: CHROME, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
page.on("pageerror", (e) => process.stderr.write(`page error: ${e.message}\n`));
await page.goto(`http://127.0.0.1:${port}/`);
await page.waitForFunction(() => window.ready === true);

let done = 0;
let failed = 0;
for (const asset of todo) {
  try {
    const dataUrl = await page.evaluate((file) => window.render(file), asset.file);
    const out = path.join(LIB, asset.thumb);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, Buffer.from(dataUrl.split(",")[1], "base64"));
    done++;
    if (done % 100 === 0) process.stdout.write(`${done}/${todo.length}\n`);
  } catch (error) {
    failed++;
    process.stderr.write(`${asset.id}: ${error.message}\n`);
  }
}
await browser.close();
server.close();
process.stdout.write(`thumbnails: ${done} rendered, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
