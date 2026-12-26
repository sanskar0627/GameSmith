import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  color,
  composeArgs,
  dockerRunning,
  envFile,
  imageExists,
  localDatabaseUrl,
  readLocalEnv,
  root,
  run,
  SANDBOX_IMAGE,
  SERVICES,
} from "./env.mjs";

const args = new Set(process.argv.slice(2));
const rebuild = args.has("--rebuild");
const stop = args.has("--stop");

function step(text) {
  console.log(`\n${color.bold("›")} ${text}`);
}

function fail(text, fix) {
  console.error(`\n${color.bad("✗")} ${text}`);
  if (fix) console.error(`  ${color.bold("Fix:")} ${fix}`);
  process.exit(1);
}

function ensureEnvFile() {
  if (!existsSync(envFile)) {
    const example = join(root, ".env.example");
    if (!existsSync(example)) fail(".env.local is missing.", "Create it from .env.example.");
    writeFileSync(envFile, readFileSync(example, "utf8"));
    console.log(`  Created .env.local from .env.example. Add your Clerk keys to it before signing in.`);
  }
  const { file } = readLocalEnv();
  const additions = [];
  if (!file.POSTGRES_PASSWORD && !file.DATABASE_URL) additions.push(["POSTGRES_PASSWORD", randomBytes(16).toString("hex")]);
  if (!file.REDIS_PASSWORD && !file.REDIS_URL) additions.push(["REDIS_PASSWORD", randomBytes(16).toString("hex")]);
  if (!file.SANDBOX_MANAGER_TOKEN) additions.push(["SANDBOX_MANAGER_TOKEN", randomBytes(32).toString("hex")]);
  if (!file.SANDBOX_MANAGER_URL) additions.push(["SANDBOX_MANAGER_URL", "http://127.0.0.1:4100"]);
  if (!file.SANDBOX_PREVIEW_ORIGIN) additions.push(["SANDBOX_PREVIEW_ORIGIN", "http://localhost:4101"]);
  if (additions.length) {
    let current = readFileSync(envFile, "utf8");
    const appended = [];
    for (const [key, value] of additions) {
      const blank = new RegExp(`^${key}=[ \\t]*$`, "m");
      if (blank.test(current)) current = current.replace(blank, `${key}=${value}`);
      else appended.push(`${key}=${value}`);
    }
    writeFileSync(envFile, current);
    if (appended.length) appendFileSync(envFile, `${current.endsWith("\n") || current === "" ? "" : "\n"}${appended.join("\n")}\n`);
    console.log(`  Added to .env.local: ${additions.map(([key]) => key).join(", ")} (values not shown).`);
  } else {
    console.log("  .env.local has the service settings.");
  }
}

async function ensureDocker() {
  let docker = dockerRunning();
  if (docker.ok) {
    console.log(`  Docker ${docker.version} is running.`);
    return;
  }
  if (docker.reason === "missing") {
    fail("Docker is not installed.", "Install Docker Desktop from https://www.docker.com/products/docker-desktop/ and open it once.");
  }
  if (platform() === "darwin") {
    console.log("  Docker isn't running. Opening Docker Desktop and waiting for it (up to 2 minutes)...");
    run("open", ["-a", "Docker"]);
    for (let i = 0; i < 60 && !docker.ok; i++) {
      await sleep(2000);
      docker = dockerRunning();
    }
    if (docker.ok) {
      console.log(`  Docker ${docker.version} is running.`);
      return;
    }
  }
  fail("Docker isn't running.", "Open Docker Desktop, wait until it says Docker is running, then run `npm run services` again.");
}

function compose(composeCommand) {
  const result = run("docker", composeArgs(...composeCommand), { stdio: "inherit" });
  return result.status === 0;
}

function migrate() {
  const { env } = readLocalEnv();
  const url = localDatabaseUrl(env);
  if (!url) fail("No database settings.", "Set POSTGRES_PASSWORD (or DATABASE_URL) in .env.local.");
  const result = run(process.execPath, ["--import", "tsx", "scripts/migrate.mts"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
  if (result.status !== 0) fail("Migrations failed.", "Read the error above, then run `npm run db:migrate`.");
}

if (stop) {
  step("Stopping local services");
  if (!compose(["stop", ...SERVICES])) process.exit(1);
  console.log(`\n${color.ok("✓")} Stopped. Data is kept in Docker volumes.`);
  process.exit(0);
}

step("Checking .env.local");
ensureEnvFile();

step("Checking Docker");
await ensureDocker();

step("Sandbox image");
if (rebuild || !imageExists(SANDBOX_IMAGE)) {
  console.log(`  Building ${SANDBOX_IMAGE} (first time takes a few minutes)...`);
  if (!compose(["--profile", "build", "build", "sandbox-image"])) {
    fail("The sandbox image did not build.", "Read the Docker output above. A retry with `npm run services -- --rebuild` often helps after a network blip.");
  }
} else {
  console.log(`  ${SANDBOX_IMAGE} is ready.`);
}

step("Starting Postgres, Redis, the sandbox manager and the preview proxy");
if (!compose(["up", "-d", "--wait", ...(rebuild ? ["--build"] : []), ...SERVICES])) {
  fail("Some services did not start.", "Run `docker compose --env-file .env.local --profile sandbox logs` to see why, then `npm run doctor`.");
}

step("Applying database migrations");
migrate();

const queue = readLocalEnv().env.AGENT_QUEUE;
console.log(`\n${color.ok("✓")} Local services are up.`);
console.log(`  Next: ${color.bold(queue === "redis" ? "npm run dev:all" : "npm run dev")} and open http://localhost:3000`);
console.log(`  Check anything with ${color.bold("npm run doctor")}; stop with ${color.bold("npm run services:stop")}.`);
