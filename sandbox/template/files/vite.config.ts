import { existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import { defineConfig, type Plugin } from "vite";

const hmrPort = Number(process.env.GS_HMR_CLIENT_PORT) || undefined;

const RUNTIME = "virtual:gamesmith-runtime";
let previewBase = "/";
let previewRoot = process.cwd();
const runtimeReporter: Plugin = {
  name: "gamesmith-runtime",
  apply: "serve",
  configResolved: (config) => {
    previewBase = config.base;
    previewRoot = config.root;
  },
  transform(code, id) {
    if (!id.endsWith("/src/main.ts") || !existsSync(join(previewRoot, "src/kit/bridge.ts"))) return undefined;
    return { code: `import { installBridge as __gsInstallBridge } from "/src/kit/bridge.ts"; __gsInstallBridge(); ${code}`, map: null };
  },
  resolveId: (id) => (id === RUNTIME ? `\0${RUNTIME}` : undefined),
  load: (id) =>
    id === `\0${RUNTIME}`
      ? `
const post = (type, extra) => { try { parent.postMessage({ type, ...extra }, "*"); } catch {} };
let crashed = false;
const report = (message, stack) => {
  crashed = true;
  post("gamesmith:error", { message: String(message || "Unknown error").slice(0, 2000), stack: stack ? String(stack).slice(0, 4000) : undefined });
};
addEventListener("error", (e) => { if (e.error || e.message) report(e.message || e.error?.message, e.error?.stack); });
addEventListener("unhandledrejection", (e) => report(e.reason?.message ?? e.reason, e.reason?.stack));
const LOADED_CLEAN_AFTER_MS = 1500;
addEventListener("load", () => setTimeout(() => { if (!crashed) post("gamesmith:ok", { reason: "load" }); }, LOADED_CLEAN_AFTER_MS));
if (import.meta.hot) {
  import.meta.hot.on("vite:error", (p) => report(p.err?.message, p.err?.frame || p.err?.stack));
  import.meta.hot.on("vite:afterUpdate", () => {
    crashed = false;
    post("gamesmith:ok", { reason: "update" });
  });
}
`
      : undefined,
  transformIndexHtml: () => [
    { tag: "script", attrs: { type: "module", src: `${previewBase}@id/__x00__${RUNTIME}` }, injectTo: "head-prepend" },
  ],
};

const ASSETS_DIR = process.env.GS_ASSETS_DIR || "/opt/assets";
const ASSETS_PREFIX = "gs-assets/";
const ASSET_TYPES: Record<string, string> = { ".glb": "model/gltf-binary", ".png": "image/png", ".json": "application/json" };
let assetIds: Set<string> | null = null;
function libraryIds(): Set<string> {
  if (assetIds) return assetIds;
  try {
    const manifest = JSON.parse(readFileSync(join(ASSETS_DIR, "manifest.json"), "utf8")) as { assets: { id: string }[] };
    assetIds = new Set(manifest.assets.map((a) => a.id));
  } catch {
    assetIds = new Set();
  }
  return assetIds;
}
function libraryFile(rel: string): string | null {
  let clean: string;
  try {
    clean = normalize(decodeURIComponent(rel.split("?")[0] ?? "")).replace(/^([/\\])+/, "");
  } catch {
    return null;
  }
  if (!clean || clean.startsWith("..") || clean.includes("\0")) return null;
  const type = ASSET_TYPES[clean.slice(clean.lastIndexOf("."))];
  const file = join(ASSETS_DIR, clean);
  if (!type || !file.startsWith(join(ASSETS_DIR, "/")) || !existsSync(file) || !statSync(file).isFile()) return null;
  return file;
}
const assetLibrary: Plugin = {
  name: "gamesmith-assets",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = req.url ?? "";
      const at = url.indexOf(`/${ASSETS_PREFIX}`);
      if (at < 0) return next();
      const file = libraryFile(url.slice(at + ASSETS_PREFIX.length + 1));
      if (!file) {
        res.statusCode = 404;
        res.end("Not in the asset library");
        return;
      }
      res.setHeader("Content-Type", ASSET_TYPES[file.slice(file.lastIndexOf("."))] ?? "application/octet-stream");
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.end(readFileSync(file));
    });
  },
  generateBundle() {
    const ids = libraryIds();
    if (!ids.size) return;
    const used = new Set<string>();
    const literal = /["'`]([a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*)["'`]/g;
    for (const id of this.getModuleIds()) {
      const code = this.getModuleInfo(id)?.code;
      if (!code) continue;
      for (const m of code.matchAll(literal)) if (ids.has(m[1]!)) used.add(m[1]!);
    }
    for (const id of used) {
      for (const rel of [`${id}.glb`, `thumbs/${id}.png`]) {
        const file = libraryFile(rel);
        if (file) this.emitFile({ type: "asset", fileName: `${ASSETS_PREFIX}${rel}`, source: readFileSync(file) });
      }
    }
  },
};

export default defineConfig({
  plugins: [runtimeReporter, assetLibrary],
  base: process.env.GS_BASE ?? "/",
  cacheDir: ".vite",
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    cors: true,
    watch: { usePolling: true, interval: 250 },
    hmr: hmrPort ? { clientPort: hmrPort } : undefined,
  },
  optimizeDeps: {
    include: [
      "three",
      "three/examples/jsm/postprocessing/EffectComposer.js",
      "three/examples/jsm/postprocessing/RenderPass.js",
      "three/examples/jsm/postprocessing/ShaderPass.js",
      "three/examples/jsm/postprocessing/OutputPass.js",
      "three/examples/jsm/postprocessing/UnrealBloomPass.js",
      "three/examples/jsm/controls/OrbitControls.js",
      "three/examples/jsm/utils/BufferGeometryUtils.js",
      "three/examples/jsm/environments/RoomEnvironment.js",
      "three/examples/jsm/geometries/RoundedBoxGeometry.js",
      "three/examples/jsm/postprocessing/FXAAPass.js",
      "three/examples/jsm/postprocessing/SMAAPass.js",
      "three/examples/jsm/postprocessing/GTAOPass.js",
      "three/examples/jsm/postprocessing/OutlinePass.js",
      "three/examples/jsm/objects/Sky.js",
      "three/examples/jsm/utils/SkeletonUtils.js",
      "three/examples/jsm/loaders/GLTFLoader.js",
      "@dimforge/rapier3d-compat",
      "three/examples/jsm/libs/meshopt_decoder.module.js",
    ],
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});
