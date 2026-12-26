import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { color, root } from "./env.mjs";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const env = { ...process.env, AGENT_QUEUE: "redis", FORCE_COLOR: process.env.FORCE_COLOR ?? "1" };
const children = [];
let stopping = false;

function start(name, paint, args) {
  const child = spawn(npm, args, { cwd: root, env, stdio: ["inherit", "pipe", "pipe"] });
  const tag = paint(`[${name}]`.padEnd(9));
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on("line", (line) => console.log(`${tag}${line}`));
  }
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.log(`${tag}exited (${signal ?? code}). Stopping the rest.`);
    shutdown(code ?? 1);
  });
  children.push(child);
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 3000).unref();
  Promise.all(children.map((child) => new Promise((resolve) => (child.exitCode === null ? child.once("exit", resolve) : resolve())))).then(() =>
    process.exit(code),
  );
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

console.log(color.dim("Starting the app and an agent worker (AGENT_QUEUE=redis). Ctrl+C stops both.\n"));
start("web", color.ok, ["run", "dev", "--", ...process.argv.slice(2)]);
start("worker", color.warn, ["run", "worker"]);
