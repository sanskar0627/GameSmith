// GameSmith Android builder service.
//
// A tiny HTTP server (no dependencies) inside the builder image. The worker
// sends it a gzipped tar of a generated Capacitor project; it runs Gradle
// offline against the pre-warmed cache and streams NDJSON back:
//   {"type":"phase","phase":"..."}  {"type":"log","line":"..."}
//   {"type":"result","ok":true,"aab":"<base64>","apk":"<base64>","badging":"...","verify":"..."}
//   {"type":"result","ok":false,"error":"..."}
//
// One build at a time (Gradle is heavy; the box is small). Every request
// needs `Authorization: Bearer $BUILDER_TOKEN`. The service is meant to sit
// on an internal network that only the worker can reach.

import { spawn } from "node:child_process";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const PORT = Number(process.env.PORT || 4200);
const TOKEN = process.env.BUILDER_TOKEN || "";
const WORK = process.env.BUILDER_WORK_DIR || "/work";
const NODE_MODULES = process.env.BUILDER_NODE_MODULES || "/opt/native/node_modules";
const BUILD_TIMEOUT_MS = Number(process.env.BUILDER_TIMEOUT_MS || 15 * 60 * 1000);
const MAX_UPLOAD = Number(process.env.BUILDER_MAX_UPLOAD || 150 * 1024 * 1024);
const BUILD_TOOLS = process.env.BUILD_TOOLS || "37.0.0";
const ANDROID_HOME = process.env.ANDROID_HOME || "/opt/android-sdk";

if (!TOKEN || TOKEN.length < 24) {
  console.error("BUILDER_TOKEN must be set (24+ characters)");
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

/** Runs a command, feeding each output line to onLine. Resolves with the exit code. */
function run(cmd, args, { cwd, env, onLine, timeoutMs, input }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let timedOut = false;
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {}
        }, timeoutMs)
      : null;
    let out = "";
    const feed = (data) => {
      const text = data.toString("utf8");
      out += text;
      if (out.length > 2_000_000) out = out.slice(-1_000_000);
      if (onLine) for (const line of text.split(/\r?\n/)) if (line.trim()) onLine(line);
    };
    child.stdout.on("data", feed);
    child.stderr.on("data", feed);
    if (input) child.stdin.end(input);
    else child.stdin.end();
    let settled = false;
    const done = (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ code: timedOut ? -1 : code, timedOut, out });
    };
    // A command that can't start (missing, not executable) must not crash the server.
    child.on("error", (error) => {
      out += `\n${error.message}`;
      done(-2);
    });
    child.on("close", (code) => done(code));
  });
}

const SAFE_ALIAS = /^[a-z][a-z0-9_-]{0,31}$/;
const SAFE_PASSWORD = /^[A-Za-z0-9_-]{16,128}$/;
const SAFE_DNAME = /^[A-Za-z0-9 .,=_'&-]{3,200}$/;

/** Generates a PKCS12 upload keystore with keytool. Returns base64 + fingerprints. */
async function keygen(body) {
  const { alias, password, dname } = body ?? {};
  if (!SAFE_ALIAS.test(alias ?? "") || !SAFE_PASSWORD.test(password ?? "") || !SAFE_DNAME.test(dname ?? "")) {
    throw Object.assign(new Error("Invalid keygen request"), { status: 400 });
  }
  const dir = path.join(WORK, `keygen-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  try {
    const file = path.join(dir, "upload.p12");
    // 10,000 days (27 years): Play requires upload keys valid past 2033.
    const result = await run(
      "keytool",
      ["-genkeypair", "-noprompt", "-storetype", "PKCS12", "-keystore", file, "-alias", alias, "-keyalg", "RSA", "-keysize", "4096",
        "-validity", "10000", "-dname", dname, "-storepass:env", "KS_PASS", "-keypass:env", "KS_PASS"],
      { cwd: dir, env: { KS_PASS: password }, timeoutMs: 60_000 },
    );
    if (result.code !== 0) throw new Error("keytool failed: " + result.out.slice(-500));
    const list = await run("keytool", ["-list", "-v", "-keystore", file, "-storetype", "PKCS12", "-storepass:env", "KS_PASS", "-alias", alias],
      { cwd: dir, env: { KS_PASS: password }, timeoutMs: 30_000 });
    const sha256 = /SHA256:\s*([0-9A-F:]+)/.exec(list.out)?.[1] ?? null;
    const sha1 = /SHA1:\s*([0-9A-F:]+)/.exec(list.out)?.[1] ?? null;
    return { p12: (await readFile(file)).toString("base64"), sha256, sha1 };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function exists(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/** Unpacks the project, runs Gradle offline, verifies and returns the artifacts. */
async function build(archive, send) {
  const dir = path.join(WORK, `job-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  try {
    send({ type: "phase", phase: "unpack" });
    // GNU tar strips leading "/" and refuses "../" members by default.
    const untar = await run("tar", ["-xzf", "-", "--no-same-owner", "--no-same-permissions", "-C", dir], {
      cwd: dir, input: archive, timeoutMs: 120_000,
    });
    if (untar.code !== 0) throw new Error("Could not unpack the project: " + untar.out.slice(-300));
    const android = path.join(dir, "android");
    if (!(await exists(path.join(android, "gradlew")))) throw new Error("The project has no android/gradlew");
    // Gradle writes build output inside included projects, so Capacitor's Android library gets a
    // writable copy per job (the image's node_modules is read-only). The build cache keeps it fast.
    await mkdir(path.join(dir, "node_modules", "@capacitor"), { recursive: true });
    const copy = await run("cp", ["-r", path.join(NODE_MODULES, "@capacitor", "android"), path.join(dir, "node_modules", "@capacitor", "android")], { cwd: dir, timeoutMs: 60_000 });
    if (copy.code !== 0) throw new Error("Could not prepare the Capacitor library: " + copy.out.slice(-300));

    send({ type: "phase", phase: "gradle" });
    // Through sh: the work dir may be a noexec tmpfs, and the exec bit may not survive packing.
    const gradle = await run(
      "sh",
      ["./gradlew", "--offline", "--no-daemon", "--build-cache", "--console=plain", "--max-workers=2", "bundleRelease", "assembleRelease"],
      {
        cwd: android,
        env: { GRADLE_OPTS: "-Xmx256m", JAVA_TOOL_OPTIONS: "" },
        timeoutMs: BUILD_TIMEOUT_MS,
        onLine: (line) => send({ type: "log", line: line.slice(0, 2000) }),
      },
    );
    if (gradle.timedOut) throw new Error(`The build took longer than ${Math.round(BUILD_TIMEOUT_MS / 60000)} minutes and was stopped.`);
    if (gradle.code !== 0) throw new Error("Gradle failed. See the log for details.");

    const aabPath = path.join(android, "app/build/outputs/bundle/release/app-release.aab");
    const apkPath = path.join(android, "app/build/outputs/apk/release/app-release.apk");
    if (!(await exists(aabPath)) || !(await exists(apkPath))) throw new Error("Gradle finished but the AAB or APK is missing.");

    send({ type: "phase", phase: "verify" });
    const tools = path.join(ANDROID_HOME, "build-tools", BUILD_TOOLS);
    const verify = await run(path.join(tools, "apksigner"), ["verify", "--verbose", "--print-certs", apkPath], { cwd: android, timeoutMs: 120_000 });
    if (verify.code !== 0) throw new Error("The APK signature did not verify: " + verify.out.slice(-500));
    const badging = await run(path.join(tools, "aapt2"), ["dump", "badging", apkPath], { cwd: android, timeoutMs: 60_000 });
    const jar = await run("jarsigner", ["-verify", aabPath], { cwd: android, timeoutMs: 120_000 });
    if (jar.code !== 0 || !/jar verified/.test(jar.out)) throw new Error("The AAB signature did not verify.");
    const assets = await run("unzip", ["-l", apkPath], { cwd: android, timeoutMs: 60_000 });

    send({
      type: "result",
      ok: true,
      aab: (await readFile(aabPath)).toString("base64"),
      apk: (await readFile(apkPath)).toString("base64"),
      verify: verify.out.slice(0, 8000),
      badging: badging.out.slice(0, 20000),
      hasIndexHtml: /assets\/public\/index\.html/.test(assets.out),
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") return json(res, 200, { ok: true, busy });
    if (!authorized(req)) return json(res, 401, { error: "Unauthorized" });

    if (req.method === "POST" && req.url === "/keygen") {
      const body = JSON.parse((await readBody(req, 16 * 1024)).toString("utf8") || "{}");
      return json(res, 200, await keygen(body));
    }

    if (req.method === "POST" && req.url === "/build") {
      if (busy) return json(res, 409, { error: "A build is already running" });
      busy = true;
      try {
        const archive = await readBody(req, MAX_UPLOAD);
        res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
        const send = (event) => res.write(JSON.stringify(event) + "\n");
        try {
          await build(archive, send);
        } catch (error) {
          send({ type: "result", ok: false, error: error instanceof Error ? error.message : String(error) });
        }
        res.end();
      } finally {
        busy = false;
      }
      return;
    }
    json(res, 404, { error: "Not found" });
  } catch (error) {
    if (!res.headersSent) json(res, error?.status ?? 500, { error: error?.status ? error.message : "Builder error" });
    else res.end();
    if (!error?.status) console.error("[builder]", error);
  }
});

server.requestTimeout = BUILD_TIMEOUT_MS + 120_000;
server.listen(PORT, "0.0.0.0", () => console.log(`[builder] listening on ${PORT}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => process.exit(0)));
