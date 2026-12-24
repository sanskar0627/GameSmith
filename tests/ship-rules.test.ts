import { describe, expect, it } from "vitest";

import {
  blockingProblems,
  bumpVersionName,
  checklist,
  isValidPackageId,
  listingProblems,
  nextVersionCode,
  packageIdProblem,
  storeStatus,
  suggestPackageId,
  versionNameProblem,
  type ChecklistInput,
} from "@/lib/ship/rules";
import type { AppListing, MobilePlaytestResult } from "@/lib/ship/types";

describe("package ids", () => {
  it.each(["com.example2.game", "com.sanskar.skyrunner", "io.studio.a1.b2", "dev.me.game"])("accepts %s", (id) => {
    expect(packageIdProblem(id)).toBeNull();
  });

  it.each([
    ["", /Choose/],
    ["game", /two parts/],
    ["Com.Studio.Game", /lowercase/],
    ["com.studio..game", /empty part/],
    ["com.1studio.game", /start with a letter/],
    ["com.new.game", /reserved word/],
    ["com.studio.class", /reserved word/],
    ["com.my-studio.game", /only lowercase letters, numbers and dots/],
    ["com.my_studio.game", /only lowercase letters, numbers and dots/],
    ["com.example.game", /belongs to someone else/],
    ["com.google.game", /belongs to someone else/],
    ["com.gamesmith.mine", /belongs to someone else/],
    [`com.${"a".repeat(120)}`, /under 100/],
  ])("rejects %j", (id, message) => {
    expect(packageIdProblem(id)).toMatch(message);
    expect(isValidPackageId(id)).toBe(false);
  });

  it("suggests valid ids from any text", () => {
    expect(suggestPackageId("Sanskar Shukla", "Sky Runner!")).toBe("com.sanskarshukla.skyrunner");
    expect(isValidPackageId(suggestPackageId("123", "new"))).toBe(true);
    expect(isValidPackageId(suggestPackageId("", "🔥🔥"))).toBe(true);
    expect(isValidPackageId(suggestPackageId("Zoë", "Ça va"))).toBe(true);
  });
});

describe("versions", () => {
  it("validates version names like iOS wants", () => {
    expect(versionNameProblem("1.0")).toBeNull();
    expect(versionNameProblem("1.2.3")).toBeNull();
    expect(versionNameProblem("1.2.3.4")).not.toBeNull();
    expect(versionNameProblem("v1")).not.toBeNull();
  });

  it("bumps patch, minor and major", () => {
    expect(bumpVersionName("1.0", "patch")).toBe("1.0.1");
    expect(bumpVersionName("1.4.9", "minor")).toBe("1.5.0");
    expect(bumpVersionName("1.4.9", "major")).toBe("2.0.0");
    expect(bumpVersionName("garbage", "patch")).toBe("1.0.1");
  });

  it("never reuses a build number", () => {
    expect(nextVersionCode({ versionCode: 1, lastBuiltCode: 0 })).toBe(1);
    expect(nextVersionCode({ versionCode: 1, lastBuiltCode: 1 })).toBe(2);
    expect(nextVersionCode({ versionCode: 9, lastBuiltCode: 3 })).toBe(9);
    expect(nextVersionCode({ versionCode: 2_100_000_000, lastBuiltCode: 2_100_000_000 })).toBe(2_100_000_000);
  });
});

const listing: AppListing = {
  title: "Sky Runner",
  shortDescription: "Run across floating islands before sunset.",
  fullDescription: "Run across floating islands, collect crystals and race the sunset. Every island is a little puzzle of jumps and timing.",
  keywords: "runner,islands",
  category: "Arcade",
  contactEmail: "me@example.com",
  website: "",
  drafted: false,
};

describe("listing limits", () => {
  it("passes a complete listing", () => expect(listingProblems(listing)).toEqual({}));
  it("flags each limit", () => {
    const problems = listingProblems({ ...listing, title: "x".repeat(31), shortDescription: "", fullDescription: "short", keywords: "k".repeat(101), contactEmail: "nope", website: "http://x.com" });
    expect(Object.keys(problems).sort()).toEqual(["contactEmail", "fullDescription", "keywords", "shortDescription", "title", "website"]);
  });
});

const passing: MobilePlaytestResult = {
  ok: true,
  at: new Date().toISOString(),
  gameVersion: 3,
  viewport: { width: 360, height: 640 },
  checks: ["console-errors", "start-screen", "pause", "restart"].map((id) => ({ id, label: id, ok: true, blocking: id === "console-errors" })),
};

function input(overrides: Partial<ChecklistInput> = {}, project: Partial<ChecklistInput["project"]> = {}): ChecklistInput {
  return {
    store: "google_play",
    targets: ["web", "android"],
    orientation: "landscape",
    completedSteps: ["platforms", "identity", "art", "listing", "privacy", "build"],
    published: { version: 3, bytes: 900_000 },
    currentVersion: 3,
    project: {
      appName: "Sky Runner",
      packageId: "com.me.skyrunner",
      versionName: "1.0.0",
      versionCode: 2,
      lastBuiltCode: 1,
      listing,
      hasIcon: true,
      screenshots: [1, 2, 3].map((i) => ({ device: "phone" as const, key: `k${i}`, width: 1920, height: 1080, source: "captured" as const })),
      hasPrivacyContact: true,
      keystoreBackedUp: true,
      ...project,
    },
    playtest: passing,
    latestBuild: {
      id: "b",
      status: "succeeded",
      phase: "done",
      versionName: "1.0.0",
      versionCode: 1,
      gameVersion: 3,
      error: null,
      aabBytes: 4_000_000,
      apkBytes: 5_000_000,
      createdAt: "",
      finishedAt: "",
      installUrl: null,
      report: { targetSdk: 37, minSdk: 26, permissions: [] },
    },
    ...overrides,
  };
}

describe("launch checklist", () => {
  it("is all clear for a complete Play project (tablet screenshots are only a warning)", () => {
    const items = checklist(input());
    expect(blockingProblems(items)).toEqual([]);
    expect(items.find((i) => i.id === "screens-tablet")).toMatchObject({ ok: false, blocking: false });
  });

  it("blocks without a published build, screenshots, privacy, a passing playtest, or a high enough target SDK", () => {
    const items = checklist(
      input(
        {
          published: null,
          completedSteps: ["identity"],
          playtest: { ...passing, ok: false, checks: [{ id: "console-errors", label: "x", ok: false, blocking: true }] },
          latestBuild: { ...input().latestBuild!, report: { targetSdk: 35 } },
        },
        { screenshots: [] },
      ),
    );
    const ids = blockingProblems(items).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(["published", "screens-phone", "listing", "privacy", "data-safety", "playtest", "console", "target-sdk"]));
  });

  it("treats a stale playtest (older than the published version) as not passed", () => {
    const items = checklist(input({ playtest: { ...passing, gameVersion: 2 } }));
    expect(items.find((i) => i.id === "playtest")).toMatchObject({ ok: false, blocking: true });
  });

  it("requires the build number to move past the last build", () => {
    const items = checklist(input({}, { versionCode: 3, lastBuiltCode: 3 }));
    expect(blockingProblems(items).map((i) => i.id)).toContain("version");
  });

  it("warns about drafted copy, a missing key backup and a published build behind the latest version", () => {
    const items = checklist(input({ currentVersion: 5 }, { listing: { ...listing, drafted: true }, keystoreBackedUp: false }));
    const warnings = items.filter((i) => !i.ok && !i.blocking).map((i) => i.id);
    expect(warnings).toEqual(expect.arrayContaining(["listing-edited", "keystore", "published-latest"]));
    expect(blockingProblems(items)).toEqual([]);
  });

  it("asks the App Store for iPhone and iPad screenshots instead of Android ones", () => {
    const items = checklist(input({ store: "app_store", targets: ["ios"] }));
    const ids = blockingProblems(items).map((i) => i.id);
    expect(ids).toEqual(["screens-iphone", "screens-ipad"]);
    expect(items.some((i) => i.id === "target-sdk")).toBe(false);
  });

  it("blocks a bundle over Play's size limit", () => {
    const items = checklist(input({ latestBuild: { ...input().latestBuild!, aabBytes: 250 * 1024 * 1024 } }));
    expect(blockingProblems(items).map((i) => i.id)).toEqual(["size"]);
  });
});

describe("store status", () => {
  it("orders stages", () => {
    expect(storeStatus({ stage: "none", building: false, hasBuild: false, uploaded: false })).toBe("draft");
    expect(storeStatus({ stage: "none", building: true, hasBuild: true, uploaded: false })).toBe("building");
    expect(storeStatus({ stage: "none", building: false, hasBuild: true, uploaded: false })).toBe("ready");
    expect(storeStatus({ stage: "none", building: false, hasBuild: true, uploaded: true })).toBe("uploaded");
    expect(storeStatus({ stage: "in_review", building: true, hasBuild: true, uploaded: true })).toBe("in_review");
    expect(storeStatus({ stage: "live", building: false, hasBuild: false, uploaded: false })).toBe("live");
  });
});
