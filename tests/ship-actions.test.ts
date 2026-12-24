import { afterEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({
    userId: clerk.userId,
    orgId: null,
    redirectToSignIn: () => {
      throw new Error("REDIRECT_TO_SIGN_IN");
    },
  }),
  currentUser: async () => null,
}));

import { markStepAction, savePlatformsAction, startAndroidBuildAction } from "@/lib/server/ship/actions";

import { createGame, createUser } from "./support/factories";

afterEach(() => {
  clerk.userId = null;
});

describe("ship wizard actions", () => {
  it("redirect signed-out callers before touching anything", async () => {
    await expect(markStepAction("00000000-0000-4000-8000-000000000000", "platforms")).rejects.toThrow("REDIRECT_TO_SIGN_IN");
  });

  it("save and answer with the fresh wizard state", async () => {
    await createUser("user_a");
    clerk.userId = "user_a";
    const game = await createGame("user_a");
    const result = await savePlatformsAction(game.id, { targets: ["web", "android"], orientation: "portrait" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.targets).toEqual(["web", "android"]);
    expect(result.data.orientation).toBe("portrait");
  });

  it("turn bad input into a message on the field instead of throwing", async () => {
    await createUser("user_a");
    clerk.userId = "user_a";
    const game = await createGame("user_a");
    expect(await savePlatformsAction(game.id, { targets: [], orientation: "portrait" })).toEqual({
      ok: false,
      error: "Pick at least one place to play",
      field: "targets",
    });
    // @ts-expect-error: callers can send anything to a server action
    expect(await markStepAction(game.id, "launch-party")).toMatchObject({ ok: false });
    expect(await markStepAction("not-a-uuid", "platforms")).toMatchObject({ ok: false });
  });

  it("treat someone else's game as gone", async () => {
    await createUser("user_a");
    await createUser("user_b");
    const game = await createGame("user_a");
    clerk.userId = "user_b";
    expect(await markStepAction(game.id, "platforms")).toEqual({ ok: false, error: "That game no longer exists." });
  });

  it("say when Android builds aren't set up", async () => {
    await createUser("user_a");
    clerk.userId = "user_a";
    const game = await createGame("user_a");
    const result = await startAndroidBuildAction(game.id);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/Android builds aren't set up/);
  });
});
