import "server-only";

import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { accessSync, constants } from "node:fs";

import { serverEnv } from "@/lib/env";
import { ITCH_CHANNEL, ITCH_TARGET } from "@/lib/portals/rules";

export const ITCH_API = "https://api.itch.io";
const TIMEOUT_MS = 15_000;

export type ItchGame = { id: number; title: string; target: string | null; url: string };
export type ItchProfile = { username: string; games: ItchGame[] };
export type ItchCheck = { ok: true; profile: ItchProfile } | { ok: false; code: "invalid" | "unreachable"; message: string };

export function normalizeItchKey(raw: string): string {
  const key = raw.trim();
  if (key.length < 20 || key.length > 200 || !/^[A-Za-z0-9_.-]+$/.test(key)) throw new RangeError("That doesn't look like an itch.io API key. Copy it from itch.io, Settings, API keys.");
  return key;
}

export function targetFromUrl(url: string): string | null {
  const m = /^https?:\/\/([a-z0-9][a-z0-9_-]*)\.itch\.io\/([a-z0-9][a-z0-9_-]*)\/?$/i.exec(url.trim());
  if (!m) return null;
  const target = `${m[1]!.toLowerCase()}/${m[2]!.toLowerCase()}`;
  return ITCH_TARGET.test(target) ? target : null;
}

async function call(path: string, key: string, fetchImpl: typeof fetch): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const res = await fetchImpl(`${ITCH_API}${path}`, {
    headers: { authorization: `Bearer ${key}`, accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, body };
}

function rejected(status: number, body: Record<string, unknown> | null) {
  return status === 401 || status === 403 || (Array.isArray(body?.errors) && body.errors.length > 0);
}

export async function verifyItchKey(key: string, fetchImpl: typeof fetch = fetch): Promise<ItchCheck> {
  try {
    const profile = await call("/profile", key, fetchImpl);
    if (rejected(profile.status, profile.body)) return { ok: false, code: "invalid", message: "itch.io didn't accept that API key." };
    if (profile.status >= 500 || !profile.body) return { ok: false, code: "unreachable", message: "itch.io didn't answer. Try again in a minute." };
    const user = profile.body.user as { username?: unknown } | undefined;
    const username = typeof user?.username === "string" ? user.username : null;
    if (!username) return { ok: false, code: "unreachable", message: "itch.io sent an answer GameSmith can't read." };
    const list = await call("/profile/games", key, fetchImpl);
    if (rejected(list.status, list.body)) return { ok: false, code: "invalid", message: "That key can't read your games. Use a key from Settings, API keys." };
    const raw = Array.isArray(list.body?.games) ? (list.body!.games as Record<string, unknown>[]) : [];
    const games = raw
      .filter((g) => typeof g.id === "number" && typeof g.url === "string")
      .map((g) => ({ id: g.id as number, title: String(g.title ?? "Untitled").slice(0, 120), url: String(g.url), target: targetFromUrl(String(g.url)) }));
    return { ok: true, profile: { username: username.slice(0, 120), games } };
  } catch {
    return { ok: false, code: "unreachable", message: "itch.io couldn't be reached. Try again in a minute." };
  }
}

export function butlerPath(): string | null {
  const configured = serverEnv().BUTLER_PATH;
  if (!configured) return null;
  try {
    accessSync(configured, constants.X_OK);
    return configured;
  } catch {
    return null;
  }
}

export type ButlerPush = {
  butler: string;
  zipPath: string;
  target: string;
  channel: string;
  userVersion: string;
  apiKey: string;
  home: string;
  timeoutMs?: number;
  spawn?: Spawn;
};

export type Spawn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export function scrub(text: string, secret: string): string {
  return secret ? text.split(secret).join("[key]") : text;
}

export function butlerPush(input: ButlerPush): Promise<{ ok: boolean; log: string }> {
  if (!ITCH_TARGET.test(input.target)) return Promise.resolve({ ok: false, log: "Invalid itch.io game." });
  if (!ITCH_CHANNEL.test(input.channel)) return Promise.resolve({ ok: false, log: "Invalid channel name." });
  const spawn: Spawn = input.spawn ?? nodeSpawn;
  return new Promise((resolve) => {
    let log = "";
    const append = (chunk: Buffer | string) => {
      log = (log + scrub(chunk.toString(), input.apiKey)).slice(-20_000);
    };
    const child = spawn(input.butler, ["push", input.zipPath, `${input.target}:${input.channel}`, "--userversion", input.userVersion, "--if-changed"], {
      env: { NODE_ENV: "production", PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: input.home, BUTLER_API_KEY: input.apiKey, BUTLER_NO_TELEMETRY: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    const timer = setTimeout(() => {
      append("\nTimed out.\n");
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, input.timeoutMs ?? 10 * 60_000);
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("error", (error: Error) => {
      clearTimeout(timer);
      append(`\n${error.message}\n`);
      resolve({ ok: false, log });
    });
    child.on("close", (code: number | null) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, log });
    });
  });
}
