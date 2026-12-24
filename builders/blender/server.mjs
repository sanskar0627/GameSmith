// GameSmith Blender worker service.
//
// A tiny HTTP server (no dependencies) inside the worker image. The app's
// worker sends one model (GLB, glTF with embedded data, OBJ or FBX) with
// options; this runs headless Blender (scripts/process.py: import, clean,
// scale, decimate, LODs, textures, rig check, preview render) and then
// gltf-transform (meshopt geometry + WebP textures), and answers JSON:
//   {"ok":true,"glb":"<base64>","lods":[{ratio,triangles,bytes,glb}],"thumbnail":"<base64 png>"|null,"report":{...}}
//   {"ok":false,"error":"..."}
//
// One job at a time (409 while busy). Every request but /health needs
// `Authorization: Bearer $WORKER_TOKEN`. Jobs use no network; run the
// container on an internal network only the app's worker can reach.

import { spawn } from "node:child_process";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const PORT = Number(process.env.PORT || 4300);
const TOKEN = process.env.WORKER_TOKEN || "";
const WORK = process.env.WORKER_WORK_DIR || "/work";
const BLENDER = process.env.BLENDER_BIN || "blender";
const GLTF_TRANSFORM = process.env.GLTF_TRANSFORM || "gltf-transform";
const PREPARE = process.env.GLTF_PREPARE || "";
const SCRIPTS = process.env.WORKER_SCRIPTS || path.join(path.dirname(new URL(import.meta.url).pathname), "scripts");
const ANIMS = process.env.ANIM_LIBRARY_DIR || "";
const JOB_TIMEOUT_MS = Number(process.env.WORKER_TIMEOUT_MS || 5 * 60 * 1000);
const MAX_UPLOAD = Number(process.env.WORKER_MAX_UPLOAD || 80 * 1024 * 1024);
const THREADS = Number(process.env.WORKER_THREADS || 2);

if (!TOKEN || TOKEN.length < 24) {
  console.error("WORKER_TOKEN must be set (24+ characters)");
  process.exit(1);
}

let busy = false;

function authorized(req) {
  const header = req.headers.authorization || "";
  const given = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
  const expected = Buffer.from(TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Upload too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Runs a command in its own process group; kills the group on timeout. */
function run(cmd, args, { cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }, timeoutMs);
    let out = "";
    const feed = (data) => {
      out += data.toString("utf8");
      if (out.length > 1_000_000) out = out.slice(-500_000);
    };
    child.stdout.on("data", feed);
    child.stderr.on("data", feed);
    let settled = false;
    const done = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: timedOut ? -1 : code, timedOut, out });
    };
    child.on("error", (error) => {
      out += `\n${error.message}`;
      done(-2);
    });
    child.on("close", (code) => done(code));
  });
}

const FORMATS = new Set(["glb", "gltf", "obj", "fbx"]);

/** Options from the x-gs-options header (base64url JSON), clamped to sane ranges. */
function parseOptions(header) {
  let raw = {};
  if (header) {
    try {
      raw = JSON.parse(Buffer.from(String(header), "base64url").toString("utf8"));
    } catch {
      throw Object.assign(new Error("Invalid options"), { status: 400 });
    }
  }
  const num = (v, min, max, fallback) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
  const lods = Array.isArray(raw.lods) ? raw.lods.filter((r) => typeof r === "number" && r > 0.01 && r < 1).slice(0, 3) : [0.5, 0.2];
  return {
    targetHeight: num(raw.targetHeight, 0.05, 50, 1),
    triangleBudget: Math.round(num(raw.triangleBudget, 200, 100_000, 12_000)),
    lods: lods.sort((a, b) => b - a),
    textureSize: [256, 512, 1024, 2048].includes(raw.textureSize) ? raw.textureSize : 1024,
    animations: raw.animations !== false,
    thumbnail: raw.thumbnail !== false,
  };
}

/** gltf-transform: meshopt geometry, WebP textures at the target size. */
async function compress(input, output, textureSize, cwd) {
  const result = await run(
    GLTF_TRANSFORM,
    ["optimize", input, output, "--compress", "meshopt", "--texture-compress", "webp", "--texture-size", String(textureSize), "--simplify", "false"],
    { cwd, timeoutMs: 120_000, env: { NODE_OPTIONS: "--max-old-space-size=768" } },
  );
  if (result.code !== 0) throw new Error("gltf-transform failed: " + result.out.slice(-600));
}

async function size(file) {
  return (await stat(file)).size;
}

async function exists(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function processModel(input, format, options) {
  const dir = path.join(WORK, `job-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  const started = Date.now();
  try {
    const source = path.join(dir, `input.${format}`);
    await writeFile(source, input);
    let blenderInput = source;
    if (PREPARE && (format === "glb" || format === "gltf")) {
      // Blender can't import meshopt-compressed glTF: decode it first.
      const decoded = path.join(dir, "decoded.glb");
      const prep = await run("node", [PREPARE, source, decoded], { cwd: dir, timeoutMs: 120_000, env: { NODE_OPTIONS: "--max-old-space-size=768" } });
      if (prep.code !== 0) throw new Error("Could not read this glTF file: " + prep.out.slice(-300));
      if (/decoded/.test(prep.out)) blenderInput = decoded;
    }
    const out = path.join(dir, "out");
    await mkdir(out);
    const blender = await run(
      BLENDER,
      ["-b", "--factory-startup", "-noaudio", "-t", String(THREADS), "--python-exit-code", "3", "-P", path.join(SCRIPTS, "process.py"), "--",
        "--input", blenderInput, "--format", blenderInput === source ? format : "glb", "--out", out, "--options", JSON.stringify(options), ...(ANIMS ? ["--anims", ANIMS] : [])],
      { cwd: dir, timeoutMs: JOB_TIMEOUT_MS, env: { HOME: dir, TMPDIR: dir } },
    );
    if (blender.timedOut) throw new Error(`Blender took longer than ${Math.round(JOB_TIMEOUT_MS / 60000)} minutes and was stopped.`);
    const reportFile = path.join(out, "report.json");
    if (!(await exists(reportFile))) {
      const reason = /GS_ERROR: (.+)/.exec(blender.out)?.[1];
      throw new Error(reason ? reason.slice(0, 300) : "Blender could not process this model: " + blender.out.slice(-400));
    }
    const report = JSON.parse(await readFile(reportFile, "utf8"));
    if (report.error) throw new Error(String(report.error).slice(0, 300));

    const main = path.join(out, "lod0.glb");
    const mainPacked = path.join(out, "lod0.packed.glb");
    await compress(main, mainPacked, options.textureSize, dir);
    const lods = [];
    for (const [i, lod] of (report.lods ?? []).entries()) {
      const file = path.join(out, `lod${i + 1}.glb`);
      if (!(await exists(file))) continue;
      const packed = path.join(out, `lod${i + 1}.packed.glb`);
      // Distant copies don't need full-size textures.
      await compress(file, packed, Math.max(256, options.textureSize / 2), dir);
      const data = await readFile(packed);
      lods.push({ ratio: lod.ratio, triangles: lod.triangles, bytes: data.length, glb: data.toString("base64") });
    }
    const glb = await readFile(mainPacked);
    const thumbFile = path.join(out, "thumb.png");
    const thumbnail = (await exists(thumbFile)) ? (await readFile(thumbFile)).toString("base64") : null;
    return {
      ok: true,
      glb: glb.toString("base64"),
      lods,
      thumbnail,
      report: {
        inputBytes: input.length,
        outputBytes: glb.length,
        uncompressedBytes: await size(main),
        inputTriangles: report.inputTriangles,
        outputTriangles: report.outputTriangles,
        meshes: report.meshes,
        materials: report.materials,
        textures: report.textures ?? [],
        dimensions: report.dimensions,
        rigged: !!report.rigged,
        rigNote: report.rigNote ?? undefined,
        animations: report.animations ?? [],
        compression: "meshopt (EXT_meshopt_compression) + WebP textures (EXT_texture_webp)",
        seconds: Math.round((Date.now() - started) / 100) / 10,
        warnings: report.warnings ?? [],
      },
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") return json(res, 200, { ok: true, busy });
    if (!authorized(req)) return json(res, 401, { ok: false, error: "Unauthorized" });
    if (req.method !== "POST" || req.url !== "/process") return json(res, 404, { ok: false, error: "Not found" });
    if (busy) return json(res, 409, { ok: false, error: "Busy" });
    const format = String(req.headers["x-gs-input"] || "").toLowerCase();
    if (!FORMATS.has(format)) return json(res, 400, { ok: false, error: "x-gs-input must be glb, gltf, obj or fbx" });
    const options = parseOptions(req.headers["x-gs-options"]);
    busy = true;
    try {
      const body = await readBody(req, MAX_UPLOAD);
      if (body.length === 0) return json(res, 400, { ok: false, error: "Empty model" });
      const result = await processModel(body, format, options);
      return json(res, 200, result);
    } finally {
      busy = false;
    }
  } catch (error) {
    const status = error.status || 422;
    if (!res.headersSent) json(res, status, { ok: false, error: String(error.message || error).slice(0, 500) });
  }
});

server.requestTimeout = JOB_TIMEOUT_MS + 60_000;
server.listen(PORT, () => console.log(`[blender-worker] listening on ${PORT}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => process.exit(0)));
