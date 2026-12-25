import { appendFileSync } from "node:fs";

import * as fc from "fast-check";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
  return { userId: null as string | null };
});
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({
    userId: clerk.userId,
    orgId: null,
    redirectToSignIn: () => {
      throw new Error("REDIRECT_TO_SIGN_IN");
    },
  }),
  currentUser: async () => null,
  clerkClient: async () => ({ users: { deleteUser: async () => ({}), getUser: async () => null } }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/ai/verify", () => ({ verifyProviderKey: async () => ({ ok: false, reason: "invalid" }) }));

import { MemoryBus } from "@/lib/server/agent/bus";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { getWallet } from "@/lib/server/billing/wallet";
import { MemoryRateLimitStore, setRateLimitStoreForTests } from "@/lib/server/rate-limit";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { fakeSandbox } from "./support/agent";
import { createGame, createUser, ledgerMatchesWallet } from "./support/factories";
import { HOSTILE_STRINGS } from "./support/fuzz";

const MODULES = {
  games: () => import("@/lib/server/games/actions"),
  keys: () => import("@/lib/server/keys-actions"),
  billing: () => import("@/lib/server/billing/actions"),
  ship: () => import("@/lib/server/ship/actions"),
  portals: () => import("@/lib/server/portals/actions"),
  account: () => import("@/lib/server/account-actions"),
};

type Action = (...args: unknown[]) => Promise<unknown>;
type Failure = { action: string; args: string; problem: string };

const failures: Failure[] = [];
let cases = 0;
let gameId = "";
let otherGameId = "";

const hostileValue = fc.oneof(
  fc.constantFrom<unknown>(...HOSTILE_STRINGS, null, undefined, 0, -1, 1e309, Number.NaN, true, [], {}, { __proto__: { admin: true } }, ["x"], { targets: "web" }),
  fc.string({ unit: "binary", maxLength: 50 }),
  fc.anything({ maxDepth: 2 }),
);

beforeEach(async () => {
  setRateLimitStoreForTests(new MemoryRateLimitStore());
  setSandboxClientForTests(fakeSandbox().client);
  setAgentRuntimeForTests({ bus: new MemoryBus(), inline: async () => {} });
  vi.stubGlobal("fetch", async () => new Response("upstream down", { status: 503 }));
  await createUser("act_a");
  await createUser("act_b");
  await getWallet("act_a");
  gameId = (await createGame("act_a")).id;
  otherGameId = (await createGame("act_b")).id;
  clerk.userId = "act_a";
});

afterEach(() => {
  vi.unstubAllGlobals();
  setSandboxClientForTests(null);
  setAgentRuntimeForTests(null);
  setRateLimitStoreForTests(null);
});

afterAll(() => {
  if (process.env.FUZZ_STATS) appendFileSync(process.env.FUZZ_STATS, `actions ${cases} cases, ${failures.length} failures\n`);
});

async function call(name: string, fn: Action, args: unknown[]) {
  cases++;
  const logged: unknown[][] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logged.push(a));
  try {
    const out = (await fn(...args)) as { ok?: boolean; error?: string } | undefined;
    if (out && typeof out === "object" && out.ok === false && /something went wrong/i.test(out.error ?? "")) {
      failures.push({ action: name, args: safeJson(args), problem: `generic error: ${String(logged[0]?.slice(1).map(describeError).join(" ")).slice(0, 300)}` });
    }
  } catch (error) {
    const message = (error as Error)?.message ?? String(error);
    if (!/REDIRECT|NEXT_REDIRECT/.test(message)) failures.push({ action: name, args: safeJson(args), problem: `threw: ${message.slice(0, 300)}` });
  } finally {
    spy.mockRestore();
  }
}

function describeError(value: unknown) {
  return value instanceof Error ? `${value.name}: ${value.message} ${String((value as { cause?: Error }).cause?.message ?? "")}` : String(value);
}

function safeJson(value: unknown) {
  try {
    return JSON.stringify(value, (_k, v) => (typeof v === "string" ? v.slice(0, 40) : v))?.slice(0, 200) ?? "undefined";
  } catch {
    return String(value).slice(0, 200);
  }
}

describe("server action fuzzing", () => {
  for (const [group, load] of Object.entries(MODULES)) {
    it(`${group} actions return clean results for hostile input`, { timeout: 240_000 }, async () => {
      const mod = (await load()) as Record<string, unknown>;
      const actions = Object.entries(mod).filter(([name, v]) => typeof v === "function" && name.endsWith("Action")) as [string, Action][];
      expect(actions.length).toBeGreaterThan(0);
      const before = failures.length;
      for (const [name, fn] of actions) {
        if (name === "deleteAccountAction") {
          for (const v of HOSTILE_STRINGS) await call(name, fn, [v]);
          continue;
        }
        for (const id of [gameId, otherGameId, ...HOSTILE_STRINGS.slice(0, 12)]) {
          for (const second of [undefined, null, "", "x".repeat(10_000), "\u0000", { a: 1 }, [1, 2], 42]) await call(name, fn, [id, second]);
        }
        await fc.assert(
          fc.asyncProperty(fc.array(hostileValue, { maxLength: 3 }), fc.boolean(), async (rest, own) => {
            await call(name, fn, [own ? gameId : rest[0], ...rest.slice(own ? 0 : 1)]);
          }),
          { numRuns: Number(process.env.FUZZ_RUNS ?? 25) },
        );
        clerk.userId = null;
        await call(name, fn, [gameId, "x"]);
        clerk.userId = "act_a";
      }
      const mine = failures.slice(before);
      if (mine.length) appendFileSync("/tmp/chaos/fuzz-actions.json", `${JSON.stringify(mine.slice(0, 30), null, 1)}\n`);
      expect(mine).toEqual([]);
      expect(await ledgerMatchesWallet("act_a")).toBe(true);
    });
  }
});
