import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: null }), currentUser: async () => null }));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { POST as savesRoute } from "@/app/api/v1/play/[gameId]/saves/route";
import { POST as sessionRoute } from "@/app/api/v1/play/[gameId]/session/route";
import { db } from "@/lib/db";
import { gameServices, playSaves } from "@/lib/db/schema";
import { publishGame } from "@/lib/server/games/publish";
import { LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { MemoryRateLimitStore, setRateLimitStoreForTests } from "@/lib/server/rate-limit";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { createServices, memoryStore, type KeyValueStore, type ServicesConfig } from "@/sandbox/template/files/src/kit/services";

import { fakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

type RunnerSave = { best: number; coins: number; owned: string[]; skin: string; boards: number; runs: number; savedAt: number; missions: { id: string; progress: number; done: boolean }[] };
type SaveModule = {
  loadSave(): RunnerSave;
  writeSave(save: RunnerSave): void;
  syncSave(save: RunnerSave): Promise<boolean>;
  normalizeSave(raw: unknown): RunnerSave;
  mergeSaves(local: RunnerSave, stored: RunnerSave): RunnerSave;
};
type Handler = (request: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

const RUNNER = path.join(process.cwd(), "sandbox/template/files/templates/runner/src");
const SERVICES = path.join(process.cwd(), "sandbox/template/files/src/kit/services.ts");
const g = globalThis as unknown as { __gsRunnerServices?: unknown };

function workspace(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "runner-save-"));
  mkdirSync(path.join(dir, "game"));
  mkdirSync(path.join(dir, "kit"));
  copyFileSync(path.join(RUNNER, "game/save.ts"), path.join(dir, "game/save.ts"));
  copyFileSync(path.join(RUNNER, "game/theme.ts"), path.join(dir, "game/theme.ts"));
  writeFileSync(
    path.join(dir, "kit/index.ts"),
    `export type Pattern = unknown;\nexport const services = (globalThis as unknown as { __gsRunnerServices: import(${JSON.stringify(SERVICES)}).Services }).__gsRunnerServices;\n`,
  );
  return dir;
}

function apiFetch(down: { offline: boolean }) {
  const routes: Record<string, Handler> = { session: sessionRoute as Handler, saves: savesRoute as Handler };
  return async (input: string, init?: RequestInit) => {
    if (down.offline) throw new TypeError("Failed to fetch");
    const url = new URL(input);
    const [, , , , gameId, resource] = url.pathname.split("/");
    const request = new Request(url, { method: init?.method ?? "GET", headers: { origin: "null", ...(init?.headers as Record<string, string>) }, body: init?.body as string | undefined });
    return routes[resource!]!(request, { params: Promise.resolve({ gameId: gameId! }) });
  };
}

let config: ServicesConfig;
let dir: string;

async function visit(storage: KeyValueStore, down = { offline: false }): Promise<SaveModule> {
  g.__gsRunnerServices = createServices({ config, fetch: apiFetch(down), storage, autoFlush: false });
  vi.resetModules();
  return (await import(path.join(dir, "game/save.ts"))) as SaveModule;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(async () => {
  setSandboxClientForTests(new SandboxClient("http://manager:4100", "t", fakeManager().fetchImpl));
  setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "runner-build-"))));
  setRateLimitStoreForTests(new MemoryRateLimitStore());
  await createUser("dev");
  const game = await createGame("dev", { currentVersion: 1 });
  await publishGame("dev", game.id);
  const [row] = await db().select().from(gameServices).where(eq(gameServices.gameId, game.id));
  config = { api: "http://localhost:3000/api/v1/play", game: game.id, key: row!.publicKey, platform: "web" };
  dir = workspace();
});

afterEach(() => {
  setSandboxClientForTests(null);
  setBuildStorageForTests(null);
  setRateLimitStoreForTests(null);
  g.__gsRunnerServices = undefined;
});

describe("runner template progress", () => {
  it("survives the next visit on a published page where localStorage lasts one visit", async () => {
    const device = memoryStore();
    const first = await visit(device);
    const save = first.loadSave();
    expect(await first.syncSave(save)).toBe(false);
    save.coins = 340;
    save.best = 1200;
    save.runs = 4;
    first.writeSave(save);
    await settle();
    const [row] = await db().select().from(playSaves).where(eq(playSaves.gameId, config.game));
    expect(row?.slot).toBe("progress");
    expect(row?.data).toMatchObject({ coins: 340, best: 1200, runs: 4 });

    const second = await visit(device);
    const next = second.loadSave();
    expect(next.coins).toBe(0);
    expect(await second.syncSave(next)).toBe(true);
    expect(next).toMatchObject({ coins: 340, best: 1200, runs: 4 });
  });

  it("falls back to the copy on the device when the network is down", async () => {
    const device = memoryStore();
    const down = { offline: true };
    const first = await visit(device, down);
    const save = first.loadSave();
    await first.syncSave(save);
    save.coins = 75;
    first.writeSave(save);
    await settle();

    const second = await visit(device, down);
    const next = second.loadSave();
    expect(await second.syncSave(next)).toBe(true);
    expect(next.coins).toBe(75);
  });

  it("does not push a fresh save over stored progress before the first sync", async () => {
    const device = memoryStore();
    const first = await visit(device);
    const save = first.loadSave();
    await first.syncSave(save);
    save.coins = 500;
    save.best = 900;
    first.writeSave(save);
    await settle();

    const second = await visit(device);
    const early = second.loadSave();
    early.best = 1500;
    second.writeSave(early);
    await settle();
    const [before] = await db().select().from(playSaves).where(eq(playSaves.gameId, config.game));
    expect(before?.data).toMatchObject({ coins: 500, best: 900 });
  });

  it("merges: newer stored progress wins but keeps the higher best score and owned skins", async () => {
    const mod = await visit(memoryStore());
    const local = mod.normalizeSave({ best: 2000, coins: 5, owned: [], runs: 9, savedAt: 10 });
    const stored = mod.normalizeSave({ best: 800, coins: 600, runs: 3, savedAt: 20 });
    expect(mod.mergeSaves(local, stored)).toMatchObject({ best: 2000, coins: 600, runs: 9, savedAt: 20 });
    expect(mod.mergeSaves(stored, local)).toBe(stored);
  });

  it("cleans junk from a stored save", async () => {
    const mod = await visit(memoryStore());
    const clean = mod.normalizeSave({ best: -4, coins: "lots", owned: ["nope", 3], skin: "nope", missions: [{ id: "x", progress: 2.7 }, null], savedAt: "x" });
    expect(clean.best).toBe(0);
    expect(clean.coins).toBe(0);
    expect(clean.owned).not.toContain("nope");
    expect(clean.owned).toContain(clean.skin);
    expect(clean.missions).toEqual([{ id: "x", progress: 2, done: false }]);
    expect(clean.savedAt).toBe(0);
    expect(mod.normalizeSave(null).boards).toBe(2);
  });
});
