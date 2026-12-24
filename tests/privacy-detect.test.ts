import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: null }), currentUser: async () => null }));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { db } from "@/lib/db";
import { appProjects, gameServices, gameVersions, games } from "@/lib/db/schema";
import { publishGame } from "@/lib/server/games/publish";
import { LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { policyBySlug, policySections } from "@/lib/server/ship/privacy";
import { getOrCreateProject, savePrivacy } from "@/lib/server/ship/projects";
import { shipState } from "@/lib/server/ship/state";
import { detectServicesUsage, NO_SERVICES } from "@/lib/services/usage";
import { dataItems, dataSafetyWarnings, derivedDataSafety } from "@/lib/ship/data-use";

import { fakeManager, type FakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

const src = (content: string, file = "src/main.ts") => [{ path: file, content }];

describe("detecting GameSmith services in a game's source", () => {
  it("finds nothing in a game that never imports services", () => {
    expect(detectServicesUsage(src('import { createGame } from "./kit";\nconst services = { save() {} };\nservices.save();'))).toEqual(NO_SERVICES);
    expect(detectServicesUsage(src("// services.submitScore(1) is not used yet"))).toEqual(NO_SERVICES);
  });

  it("maps each call to what it sends", () => {
    const usage = detectServicesUsage(
      src(`import { createGame, services } from "./kit";
await services.ready();
void services.submitScore(score);
services.levelStart(1);
const saved = await services.load("main");
services?.setName(name);`),
    );
    expect(usage).toEqual({ services: true, leaderboards: true, names: true, saves: true, achievements: false, analytics: true, daily: false });
  });

  it("follows aliases, namespace imports and createServices instances", () => {
    expect(detectServicesUsage(src('import { services as sv } from "../kit";\nsv.unlock("a");', "src/game/hud.ts")).achievements).toBe(true);
    expect(detectServicesUsage(src('import * as kit from "./kit";\nkit.services.track("coin");')).analytics).toBe(true);
    expect(detectServicesUsage(src('import { createServices } from "./kit/services";\nconst api = createServices();\napi.daily();')).daily).toBe(true);
  });

  it("ignores the kit itself and files outside src", () => {
    const kitFile = readFileSync(path.join(process.cwd(), "sandbox/template/files/src/kit/services.ts"), "utf8");
    expect(detectServicesUsage([{ path: "src/kit/services.ts", content: kitFile }, { path: "scripts/x.ts", content: 'import { services } from "./kit"; services.save(1);' }])).toEqual(NO_SERVICES);
  });

  it("counts boards and achievements declared in gamesmith.json", () => {
    const usage = detectServicesUsage([], { boards: [{ id: "main", order: "desc", unit: "points", min: 0, max: 10 }], achievements: [] });
    expect(usage).toMatchObject({ services: true, leaderboards: true, achievements: false });
  });

  it("sees the runner template's progress saves", () => {
    const save = readFileSync(path.join(process.cwd(), "sandbox/template/files/templates/runner/src/game/save.ts"), "utf8");
    expect(detectServicesUsage([{ path: "src/game/save.ts", content: save }])).toMatchObject({ services: true, saves: true, leaderboards: false });
  });
});

describe("store answers from usage", () => {
  const full = { services: true, leaderboards: true, names: true, saves: true, achievements: true, analytics: true, daily: true };

  it("lists each data type with its Play and App Store category", () => {
    const items = dataItems(full);
    expect(items.map((i) => i.id)).toEqual(["device-id", "interactions", "gameplay", "nickname"]);
    expect(items.find((i) => i.id === "device-id")).toMatchObject({ play: "Device or other IDs", apple: "Identifiers: Device ID" });
    expect(items.find((i) => i.id === "nickname")).toMatchObject({ play: "Personal info: Name", optional: true });
    expect(items.find((i) => i.id === "gameplay")!.label).toBe("Scores, saved progress and achievements");
    expect(dataItems(NO_SERVICES)).toEqual([]);
    expect(dataItems(null)).toEqual([]);
  });

  it("derives truthful toggles and warns when the owner turns detected data off", () => {
    const derived = derivedDataSafety(full);
    expect(derived).toMatchObject({ collectsData: true, usesAnalytics: true, localStorageOnly: false, sharesData: false, usesAds: false });
    expect(dataSafetyWarnings(derived, full)).toEqual([]);
    const hidden = { ...derived, collectsData: false, usesAnalytics: false, localStorageOnly: true };
    expect(dataSafetyWarnings(hidden, full).map((w) => w.field)).toEqual(["collectsData", "usesAnalytics", "localStorageOnly"]);
    expect(derivedDataSafety(NO_SERVICES)).toMatchObject({ collectsData: false, usesAnalytics: false, localStorageOnly: true });
  });
});

describe("privacy answers follow the published game", () => {
  let manager: FakeManager;

  beforeEach(async () => {
    manager = fakeManager();
    setSandboxClientForTests(new SandboxClient("http://manager:4100", "t", manager.fetchImpl));
    setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "privacy-"))));
    await createUser("dev", { email: "dev@example.com", name: "Dev" });
  });

  afterEach(() => {
    setSandboxClientForTests(null);
    setBuildStorageForTests(null);
  });

  const policyText = async (slug: string) => policySections((await policyBySlug(slug))!).flatMap((s) => [s.title, ...s.body]).join("\n");

  it("a game using services gets collected-data answers and a policy that says what is sent", async () => {
    manager.state.files.set("src/main.ts", 'import { services } from "./kit";\nservices.submitScore(10);\nservices.levelComplete(1);\nservices.save({ coins: 1 });');
    const game = await createGame("dev", { currentVersion: 1 });
    await publishGame("dev", game.id);
    const [row] = await db().select().from(gameServices).where(eq(gameServices.gameId, game.id));
    expect(row!.usage).toMatchObject({ services: true, leaderboards: true, analytics: true, saves: true, names: false });

    const project = await getOrCreateProject("dev", game.id);
    expect(project.dataSafety).toMatchObject({ collectsData: true, usesAnalytics: true, localStorageOnly: false });
    const text = await policyText(project.privacySlug);
    expect(text).toContain("collects a small amount of anonymous game data");
    expect(text).toContain("A random player ID");
    expect(text).toContain("leaderboards, backing up your progress and play statistics");
    expect(text).not.toContain("does not collect");
    expect(text).not.toContain("does not need an internet connection");

    const state = await shipState("dev", game.id);
    expect(state.dataUse.items.map((i) => i.id)).toEqual(["device-id", "interactions", "gameplay"]);
    expect(state.dataUse.warnings).toEqual([]);
  });

  it("keeps the owner's edits, warns about the mismatch, and takes usage from the server", async () => {
    manager.state.files.set("src/main.ts", 'import { services } from "./kit";\nservices.track("jump");');
    const game = await createGame("dev", { currentVersion: 1 });
    await publishGame("dev", game.id);
    await getOrCreateProject("dev", game.id);
    await savePrivacy("dev", game.id, {
      privacy: { publisher: "Dev", contactEmail: "dev@example.com", extra: "" },
      dataSafety: { collectsData: false, sharesData: false, localStorageOnly: true, usesAds: false, usesAnalytics: false, services: NO_SERVICES },
    });
    const [project] = await db().select().from(appProjects).where(eq(appProjects.gameId, game.id));
    expect(project!.dataSafety).toMatchObject({ collectsData: false, usesAnalytics: false, services: { services: true, analytics: true } });

    const state = await shipState("dev", game.id);
    expect(state.dataUse.warnings.map((w) => w.field)).toEqual(["collectsData", "usesAnalytics"]);
    for (const store of ["google_play", "app_store"] as const) {
      expect(state.stores[store].checklist.find((i) => i.id === "data-match")).toMatchObject({ ok: false, blocking: false });
    }
    expect(await policyText(project!.privacySlug)).toContain("does not collect");

    manager.state.files.set("src/main.ts", 'import { services } from "./kit";\nservices.submitScore(3);');
    await publishGame("dev", game.id);
    const [after] = await db().select().from(appProjects).where(eq(appProjects.gameId, game.id));
    expect(after!.dataSafety.collectsData).toBe(false);
  });

  it("a game without services keeps the nothing-collected policy", async () => {
    const game = await createGame("dev", { currentVersion: 1 });
    await publishGame("dev", game.id);
    const project = await getOrCreateProject("dev", game.id);
    expect(project.dataSafety).toMatchObject({ collectsData: false, usesAnalytics: false, localStorageOnly: true, services: NO_SERVICES });
    const text = await policyText(project.privacySlug);
    expect(text).toContain("does not collect");
    expect(text).toContain("no accounts, ads or analytics");
    expect((await shipState("dev", game.id)).dataUse.items).toEqual([]);
  });

  it("updates answers the owner hasn't reviewed when a new publish starts using services", async () => {
    const game = await createGame("dev", { currentVersion: 1 });
    await publishGame("dev", game.id);
    const project = await getOrCreateProject("dev", game.id);
    expect(project.dataSafety.collectsData).toBe(false);
    manager.state.files.set("src/main.ts", 'import { services } from "./kit";\nservices.unlock("win");');
    await publishGame("dev", game.id);
    const [after] = await db().select().from(appProjects).where(eq(appProjects.gameId, game.id));
    expect(after!.dataSafety).toMatchObject({ collectsData: true, usesAnalytics: true, services: { achievements: true } });
  });

  it("reads the published version's saved source for games published before detection existed", async () => {
    manager.state.files.set("src/main.ts", 'import { services } from "./kit";\nservices.setName("Nova");');
    manager.state.snapshots.set("v1", new Map(manager.state.files));
    const game = await createGame("dev", { currentVersion: 1 });
    await db().insert(gameVersions).values({ gameId: game.id, number: 1, label: "First", status: "ready", snapshotKey: "v1" });
    manager.state.files.set("src/main.ts", "start()");
    await publishGame("dev", game.id);
    await db().update(gameServices).set({ usage: null }).where(eq(gameServices.gameId, game.id));
    const fresh = (await db().select().from(games).where(eq(games.id, game.id)))[0]!;
    expect(fresh.publishedBuildId).toBeTruthy();

    const state = await shipState("dev", game.id);
    expect(state.dataUse.detected).toMatchObject({ services: true, names: true });
    expect(state.dataUse.items.map((i) => i.id)).toContain("nickname");
    const [row] = await db().select().from(gameServices).where(eq(gameServices.gameId, game.id));
    expect(row!.usage).toMatchObject({ names: true });
  });
});
