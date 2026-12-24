import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { wallets } from "@/lib/db/schema";
import { getWallet } from "@/lib/server/billing/wallet";

import { createUser } from "./support/factories";

/**
 * Every app page reads the wallet for the sidebar meter. In the steady state
 * that read must not take the wallet's row lock, or a user's concurrent page
 * loads (and a settling run) queue behind each other.
 */
describe("getWallet", () => {
  it("reads without the row lock while the period is current", async () => {
    await createUser("user_a");
    const first = await getWallet("user_a"); // creates the wallet and its period
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = db().transaction(async (tx) => {
      await tx.select().from(wallets).where(eq(wallets.userId, "user_a")).for("update");
      locked();
      await gate;
    });
    await isLocked;
    const started = Date.now();
    const read = await getWallet("user_a");
    expect(Date.now() - started).toBeLessThan(1000);
    expect(read.granted).toBe(first.granted);
    release();
    await holder;
  });

  it("still rolls an ended period over (with the lock)", async () => {
    await createUser("user_a");
    await getWallet("user_a", db(), new Date("2026-10-05T00:00:00Z"));
    const next = await getWallet("user_a", db(), new Date("2026-11-02T00:00:00Z"));
    expect(next.periodStart.toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });
});
