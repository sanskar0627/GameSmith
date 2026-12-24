import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import type { VerifyResult } from "@/lib/ai/verify";
import { open, parseKeyring, seal } from "@/lib/crypto/keyring";
import { db } from "@/lib/db";
import { providerKeys } from "@/lib/db/schema";
import {
  KeyFormatError,
  keyContext,
  keyOwner,
  listProviderKeys,
  normalizeKey,
  readProviderKey,
  reverifyProviderKey,
  saveProviderKey,
} from "@/lib/server/keys";

import { createUser } from "./support/factories";

const ok = async (): Promise<VerifyResult> => ({ ok: true });
const rejected = async (): Promise<VerifyResult> => ({ ok: false, reason: "invalid" });
const down = async (): Promise<VerifyResult> => ({ ok: false, reason: "unreachable" });

describe("key format checks", () => {
  it("knows each provider's prefix, most specific first", () => {
    expect(keyOwner("sk-ant-api03-xxxxxxxxxxxxxxxx")).toBe("anthropic");
    expect(keyOwner("sk-or-v1-xxxxxxxxxxxxxxxx")).toBe("openrouter");
    expect(keyOwner("sk-proj-xxxxxxxxxxxxxxxx")).toBe("openai");
    expect(keyOwner("0b1c2d3e-aaaa-bbbb-cccc-1234567890ab:secret")).toBeNull();
  });

  it("catches a key pasted under the wrong provider before calling anyone", () => {
    expect(() => normalizeKey("sk-ant-api03-xxxxxxxxxxxxxxxx", "openai")).toThrow("looks like an Anthropic key");
    expect(() => normalizeKey("sk-or-v1-xxxxxxxxxxxxxxxx", "anthropic")).toThrow("looks like an OpenRouter key");
    expect(normalizeKey("sk-ant-api03-xxxxxxxxxxxxxxxx", "anthropic")).toBe("sk-ant-api03-xxxxxxxxxxxxxxxx");
    // Unknown shapes are left to the provider to judge.
    expect(normalizeKey("0b1c2d3e-aaaa-bbbb-cccc-1234567890ab:secret", "fal")).toContain(":secret");
  });
});

describe("stored keys", () => {
  it("never stores or returns the plaintext, and binds the ciphertext to user and provider", async () => {
    await createUser("user_a");
    const key = "sk-ant-api03-SECRET-0000000000-wxyz";
    const summary = await saveProviderKey("user_a", "anthropic", key, { verify: ok });
    expect(JSON.stringify(summary)).not.toContain("SECRET");
    expect(summary.last4).toBe("wxyz");
    const [row] = await db().select().from(providerKeys).where(eq(providerKeys.userId, "user_a"));
    expect(row.ciphertext).not.toContain("SECRET");
    const ring = parseKeyring(process.env.KEY_ENCRYPTION_KEYS!);
    expect(open(ring, row, keyContext("user_a", "anthropic"))).toBe(key);
    expect(() => open(ring, row, keyContext("user_b", "anthropic"))).toThrow();
    expect(() => open(ring, row, keyContext("user_a", "openai"))).toThrow();
  });

  it("re-encrypts old rows lazily without touching updatedAt", async () => {
    await createUser("user_a");
    await saveProviderKey("user_a", "openai", "sk-proj-0000000000000000", { verify: ok });
    const [before] = await db().select().from(providerKeys);
    const old = parseKeyring(`1:${Buffer.alloc(32, 1).toString("base64")}`);
    await db()
      .update(providerKeys)
      .set({ ...seal(old, "sk-proj-0000000000000000", keyContext("user_a", "openai")), updatedAt: before.updatedAt })
      .where(eq(providerKeys.id, before.id));
    expect(await readProviderKey("user_a", "openai")).toBe("sk-proj-0000000000000000");
    const [after] = await db().select().from(providerKeys);
    expect(after.keyVersion).toBe(2);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it("checks a saved key again: valid, rejected, or left alone when unreachable", async () => {
    await createUser("user_a");
    await saveProviderKey("user_a", "openrouter", "sk-or-v1-0000000000000000", { verify: down });
    expect((await listProviderKeys("user_a"))[0].status).toBe("unverified");
    expect((await reverifyProviderKey("user_a", "openrouter", { verify: down })).status).toBe("unverified");
    expect((await reverifyProviderKey("user_a", "openrouter", { verify: ok })).status).toBe("valid");
    const verify = vi.fn(rejected);
    expect((await reverifyProviderKey("user_a", "openrouter", { verify })).status).toBe("invalid");
    expect(verify).toHaveBeenCalledWith("openrouter", "sk-or-v1-0000000000000000");
    expect(await readProviderKey("user_a", "openrouter")).toBeNull();
  });

  it("refuses to re-check a key that can no longer be decrypted", async () => {
    await createUser("user_a");
    await saveProviderKey("user_a", "anthropic", "sk-ant-api03-0000000000000000", { verify: ok });
    await db().update(providerKeys).set({ keyVersion: 9 });
    await expect(reverifyProviderKey("user_a", "anthropic", { verify: ok })).rejects.toBeInstanceOf(KeyFormatError);
  });
});
