import { existsSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";

import {
  agentQueue,
  color,
  composeArgs,
  dockerRunning,
  imageExists,
  localDatabaseUrl,
  localRedisUrl,
  MANAGER_IMAGE,
  readLocalEnv,
  redact,
  root,
  run,
  SANDBOX_IMAGE,
} from "./env.mjs";

const results = [];

function report(status, name, detail, fix) {
  results.push({ status, name, detail, fix });
  const mark = status === "ok" ? color.ok("✓") : status === "warn" ? color.warn("!") : color.bad("✗");
  console.log(`${mark} ${name}${detail ? color.dim(`  ${detail}`) : ""}`);
  if (fix && status !== "ok") console.log(`    ${color.bold("Fix:")} ${fix}`);
}

function portOpen(port, host = "127.0.0.1", timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host });
    const done = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

function checkNode() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  const ok = major > 22 || (major === 22 && minor >= 12);
  report(ok ? "ok" : "fail", "Node.js", `v${process.versions.node}`, "Install Node.js 22.12 or newer (for example `brew install node@22`).");
  const installed = existsSync(join(root, "node_modules", "next"));
  report(installed ? "ok" : "fail", "Dependencies installed", installed ? "" : "node_modules is missing", "Run `npm install`.");
  return installed;
}

function checkEnv(env, exists) {
  if (!exists) {
    report("fail", ".env.local", "missing", "Run `cp .env.example .env.local`, add your Clerk keys, then `npm run services`.");
    return;
  }
  report("ok", ".env.local", "found");
  const pk = env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";
  const sk = env.CLERK_SECRET_KEY ?? "";
  report(/^pk_(test|live)_/.test(pk) ? "ok" : "fail", "Clerk publishable key", pk ? pk.slice(0, 8) + "…" : "not set", "Copy NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY from dashboard.clerk.com > API keys into .env.local.");
  report(/^sk_(test|live)_/.test(sk) ? "ok" : "fail", "Clerk secret key", sk ? sk.slice(0, 8) + "…" : "not set", "Copy CLERK_SECRET_KEY from dashboard.clerk.com > API keys into .env.local.");
  if (pk && sk && pk.startsWith("pk_live_") !== sk.startsWith("sk_live_")) {
    report("fail", "Clerk keys match", "one is live, one is test", "Use both keys from the same Clerk instance.");
  }
  const dbUrl = localDatabaseUrl(env);
  report(dbUrl ? "ok" : "fail", "Database settings", dbUrl ? redact(dbUrl) : "not set", "Add POSTGRES_PASSWORD (any random string) to .env.local, or run `npm run services` to add one.");
  const redisUrl = localRedisUrl(env);
  report(redisUrl ? "ok" : "warn", "Redis settings", redisUrl ? redact(redisUrl) : "not set", "Run `npm run services` to add REDIS_PASSWORD.");
  const sandboxReady = env.SANDBOX_MANAGER_URL && env.SANDBOX_MANAGER_TOKEN;
  report(sandboxReady ? "ok" : "fail", "Sandbox settings", sandboxReady ? env.SANDBOX_MANAGER_URL : "SANDBOX_MANAGER_URL or SANDBOX_MANAGER_TOKEN not set", "Run `npm run services`; it adds them to .env.local.");
  const models = ["PLATFORM_ANTHROPIC_API_KEY", "PLATFORM_OPENAI_API_KEY", "PLATFORM_OPENROUTER_API_KEY"].filter((key) => env[key]);
  report(models.length ? "ok" : "warn", "Model keys", models.length ? models.join(", ") : "none: only models with your own key (Settings > API keys) will work", "Add PLATFORM_OPENROUTER_API_KEY (or another PLATFORM_* key) to .env.local to pay with sparks.");
  report("ok", "Agent queue", agentQueue(env) === "redis" ? "redis: runs need `npm run worker` (or `npm run dev:all`)" : "inline: runs execute inside `npm run dev`");
}

function checkDocker() {
  const docker = dockerRunning();
  if (!docker.ok) {
    report("fail", "Docker", docker.reason === "missing" ? "not installed" : "not running", docker.reason === "missing" ? "Install Docker Desktop, open it once, then run `npm run services`." : "Open Docker Desktop, wait until it says Docker is running, then run `npm run services`.");
    return false;
  }
  report("ok", "Docker", `engine ${docker.version}`);
  report(imageExists(SANDBOX_IMAGE) ? "ok" : "fail", "Sandbox image", SANDBOX_IMAGE, "Run `npm run services` (it builds the image the first time).");
  report(imageExists(MANAGER_IMAGE) ? "ok" : "fail", "Sandbox manager image", MANAGER_IMAGE, "Run `npm run services`.");
  const ps = run("docker", composeArgs("ps", "--format", "{{.Service}} {{.State}} {{.Health}}"));
  const states = Object.fromEntries(
    (ps.stdout ?? "")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [service, state, health] = line.split(" ");
        return [service, health ? `${state} (${health})` : state];
      }),
  );
  for (const service of ["postgres", "redis", "sandbox-manager", "sandbox-proxy"]) {
    const state = states[service];
    report(state?.startsWith("running") ? "ok" : "fail", `Container ${service}`, state ?? "not running", "Run `npm run services`.");
  }
  return true;
}

async function checkPorts() {
  const app = await portOpen(3000);
  report(app ? "warn" : "ok", "Port 3000 (app)", app ? "in use: fine if that is `npm run dev`, otherwise stop the other program" : "free");
  for (const [port, name] of [
    [5432, "Postgres"],
    [6379, "Redis"],
    [4100, "Sandbox manager"],
    [4101, "Preview proxy"],
  ]) {
    const open = await portOpen(port);
    report(open ? "ok" : "fail", `Port ${port} (${name})`, open ? "answering" : "nothing listening", "Run `npm run services`. If another program owns the port, stop it first.");
  }
}

async function checkDatabase(env) {
  const url = localDatabaseUrl(env);
  if (!url) return;
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { max: 1, connect_timeout: 3, onnotice: () => {} });
  try {
    await withTimeout(sql`select 1`, 4000, "Postgres");
    report("ok", "Postgres connection", redact(url));
  } catch (error) {
    const code = error?.code ?? error?.errors?.[0]?.code;
    const fixes = {
      ECONNREFUSED: "Run `npm run services`.",
      "28P01": "POSTGRES_PASSWORD in .env.local does not match the database volume. Put back the old password, or reset with `docker compose --env-file .env.local down -v` (deletes local data) and `npm run services`.",
      "3D000": "The database does not exist. Run `npm run services`.",
    };
    report("fail", "Postgres connection", `${code ?? ""} ${error?.message ?? error}`.trim(), fixes[code] ?? "Run `npm run services`, then check DATABASE_URL.");
    await sql.end({ timeout: 1 }).catch(() => {});
    return;
  }
  try {
    const journal = JSON.parse(readFileSync(join(root, "drizzle", "meta", "_journal.json"), "utf8")).entries.length;
    const [{ count }] = await sql`select count(*)::int as count from drizzle.__drizzle_migrations`.catch(() => [{ count: 0 }]);
    report(count >= journal ? "ok" : "fail", "Database migrations", `${count} of ${journal} applied`, "Run `npm run db:migrate`.");
  } finally {
    await sql.end({ timeout: 1 }).catch(() => {});
  }
}

async function checkRedis(env) {
  const url = localRedisUrl(env);
  if (!url) return;
  const { Redis } = await import("ioredis");
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 2000, retryStrategy: () => null, enableOfflineQueue: false });
  redis.on("error", () => {});
  try {
    await withTimeout(redis.connect(), 3000, "Redis");
    await redis.ping();
    report("ok", "Redis connection", redact(url));
    if (agentQueue(env) === "redis") {
      const { Queue } = await import("bullmq");
      const queue = new Queue("agent-runs", { connection: redis.duplicate({ maxRetriesPerRequest: null }) });
      const workers = await withTimeout(queue.getWorkersCount(), 3000, "worker count").catch(() => -1);
      await queue.close();
      report(workers > 0 ? "ok" : "fail", "Agent worker", workers >= 0 ? `${workers} running` : "unknown", "Run `npm run worker` in another terminal, or use `npm run dev:all`.");
    }
  } catch (error) {
    const required = agentQueue(env) === "redis";
    report(required ? "fail" : "warn", "Redis connection", error?.message ?? String(error), "Run `npm run services`. Check REDIS_PASSWORD in .env.local matches the Redis volume.");
  } finally {
    redis.disconnect();
  }
}

async function checkSandbox(env) {
  if (!env.SANDBOX_MANAGER_URL) return;
  try {
    const res = await fetch(`${env.SANDBOX_MANAGER_URL.replace(/\/$/, "")}/healthz`, { signal: AbortSignal.timeout(2000) });
    report(res.ok ? "ok" : "fail", "Sandbox manager health", `${env.SANDBOX_MANAGER_URL} answered ${res.status}`, "Run `npm run services`, then `docker compose --env-file .env.local --profile sandbox logs sandbox-manager`.");
  } catch {
    report("fail", "Sandbox manager health", `${env.SANDBOX_MANAGER_URL} unreachable`, "Run `npm run services`.");
  }
  if (env.SANDBOX_MANAGER_TOKEN) {
    try {
      const res = await fetch(`${env.SANDBOX_MANAGER_URL.replace(/\/$/, "")}/v1/sandboxes/doctor-check`, {
        headers: { authorization: `Bearer ${env.SANDBOX_MANAGER_TOKEN}` },
        signal: AbortSignal.timeout(2000),
      });
      const tokenOk = res.status !== 401 && res.status !== 403;
      report(tokenOk ? "ok" : "fail", "Sandbox manager token", tokenOk ? "accepted" : `rejected (${res.status})`, "The manager started with a different SANDBOX_MANAGER_TOKEN. Run `npm run services` to recreate it with the current .env.local.");
    } catch {
    }
  }
}

console.log(color.bold("GameSmith doctor\n"));
const { env, exists } = readLocalEnv();
const installed = checkNode();
checkEnv(env, exists);
const docker = checkDocker();
await checkPorts();
if (installed) {
  await checkDatabase(env);
  await checkRedis(env);
}
if (docker) await checkSandbox(env);

const failed = results.filter((r) => r.status === "fail");
const warned = results.filter((r) => r.status === "warn");
console.log("");
if (failed.length) {
  console.log(color.bad(`${failed.length} problem${failed.length === 1 ? "" : "s"} to fix`) + (warned.length ? color.dim(`, ${warned.length} warning${warned.length === 1 ? "" : "s"}`) : ""));
  process.exitCode = 1;
} else {
  console.log(color.ok("Everything GameSmith needs is ready.") + (warned.length ? color.dim(` ${warned.length} warning${warned.length === 1 ? "" : "s"} above.`) : ""));
}
