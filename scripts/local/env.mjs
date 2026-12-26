import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../..", import.meta.url));
export const envFile = join(root, ".env.local");

export const SANDBOX_IMAGE = "gamesmith-sandbox:latest";
export const MANAGER_IMAGE = "gamesmith-sandbox-manager:latest";
export const SERVICES = ["postgres", "redis", "sandbox-manager", "sandbox-proxy"];

export function parseEnv(text) {
  const values = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[match[1]] = value;
  }
  return values;
}

export function readLocalEnv() {
  const file = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
  const merged = { ...file };
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && value !== "") merged[key] = value;
  return { exists: existsSync(envFile), file, env: merged };
}

export function localDatabaseUrl(env, database = "gamesmith") {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (!env.POSTGRES_PASSWORD) return undefined;
  return `postgres://gamesmith:${encodeURIComponent(env.POSTGRES_PASSWORD)}@localhost:5432/${database}`;
}

export function localRedisUrl(env) {
  if (env.REDIS_URL) return env.REDIS_URL;
  if (!env.REDIS_PASSWORD) return undefined;
  return `redis://:${encodeURIComponent(env.REDIS_PASSWORD)}@127.0.0.1:6379`;
}

export function agentQueue(env) {
  return env.AGENT_QUEUE || (env.NODE_ENV === "production" ? "redis" : "inline");
}

export function redact(url) {
  return url ? url.replace(/\/\/([^:@/]*):[^@/]*@/, "//$1:***@") : url;
}

export function run(command, args, options = {}) {
  return spawnSync(command, args, { cwd: root, encoding: "utf8", ...options });
}

export function dockerRunning() {
  const result = run("docker", ["info", "--format", "{{.ServerVersion}}"]);
  if (result.error) return { ok: false, reason: "missing" };
  if (result.status !== 0) return { ok: false, reason: "stopped" };
  return { ok: true, version: result.stdout.trim() };
}

export function imageExists(image) {
  return run("docker", ["image", "inspect", image, "--format", "{{.Id}}"]).status === 0;
}

export function composeArgs(...rest) {
  return ["compose", "--env-file", ".env.local", "--profile", "sandbox", ...rest];
}

export const color = {
  ok: (text) => `\x1b[32m${text}\x1b[0m`,
  bad: (text) => `\x1b[31m${text}\x1b[0m`,
  warn: (text) => `\x1b[33m${text}\x1b[0m`,
  dim: (text) => `\x1b[2m${text}\x1b[0m`,
  bold: (text) => `\x1b[1m${text}\x1b[0m`,
};
