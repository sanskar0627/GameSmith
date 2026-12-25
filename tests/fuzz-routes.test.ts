import { appendFileSync } from "node:fs";
import { join } from "node:path";

import * as fc from "fast-check";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
  return { userId: null as string | null, headers: new Headers() };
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
  clerkClient: async () => ({ users: { getUser: async () => null } }),
}));
vi.mock("next/headers", () => ({ headers: async () => clerk.headers, cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock("next/server", async (original) => ({ ...(await original<Record<string, unknown>>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {}, revalidateTag: () => {} }));

import { db } from "@/lib/db";
import { gameVersions, games, messages } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { getWallet } from "@/lib/server/billing/wallet";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { fakeSandbox } from "./support/agent";
import { createGame, createUser, ledgerMatchesWallet } from "./support/factories";
import {
  HOSTILE_BODIES,
  HOSTILE_STRINGS,
  HTTP_METHODS,
  listRouteFiles,
  looksLikeLeak,
  paramNames,
  readSome,
  routeSegments,
  type RouteHandler,
} from "./support/fuzz";

const API_ROOT = join(process.cwd(), "app/api");
const files = listRouteFiles(API_ROOT);

type Failure = { route: string; method: string; params: Record<string, unknown>; body: string; status: number; snippet: string };

const stats = { cases: 0, failures: [] as Failure[] };

const PLAUSIBLE: Record<string, string[]> = {
  runId: ["00000000-0000-4000-8000-000000000001"],
  version: ["1", "0", "2"],
  assetId: ["00000000-0000-4000-8000-000000000002"],
  buildId: ["00000000-0000-4000-8000-000000000003"],
  file: ["index.html", "icon.png"],
  platform: ["android", "ios", "pwa", "web"],
  portal: ["itch", "crazygames", "poki"],
  board: ["high-scores", "main"],
  path: ["src/main.ts", "index.html"],
};

let ownGameId = "";
let otherGameId = "";

beforeEach(async () => {
  const sandbox = fakeSandbox({ "package.json": "{}", "src/main.ts": "start()", "index.html": "<html></html>" });
  setSandboxClientForTests(sandbox.client);
  setAgentRuntimeForTests({ bus: new MemoryBus(), inline: async () => {} });
  await createUser("fuzz_a");
  await createUser("fuzz_b");
  await getWallet("fuzz_a");
  await getWallet("fuzz_b");
  ownGameId = (await createGame("fuzz_a", { title: "Mine" })).id;
  otherGameId = (await createGame("fuzz_b", { title: "Theirs" })).id;
  clerk.userId = "fuzz_a";
});

afterAll(() => {
  setSandboxClientForTests(null);
  setAgentRuntimeForTests(null);
  if (process.env.FUZZ_STATS) appendFileSync(process.env.FUZZ_STATS, `routes ${stats.cases} cases, ${stats.failures.length} failures\n`);
});

function paramsFor(segments: string[], override: Record<string, string>): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const { name, catchAll } of paramNames(segments)) {
    const value = override[name] ?? (name === "gameId" ? ownGameId : PLAUSIBLE[name]?.[0] ?? "x");
    out[name] = catchAll ? value.split("/") : value;
  }
  return out;
}

function urlFor(segments: string[], params: Record<string, string | string[]>): string {
  const path = segments
    .map((s) => {
      const m = /^\[(?:\.\.\.)?([^\]]+)\]$/.exec(s);
      if (!m) return s;
      const v = params[m[1]!];
      const enc = (x: string) => encodeURIComponent(x.toWellFormed());
      return Array.isArray(v) ? v.map(enc).join("/") : enc(v ?? "");
    })
    .join("/");
  return `http://localhost:3000/api/${path}`;
}

async function hit(
  file: string,
  method: string,
  handler: RouteHandler,
  params: Record<string, string | string[]>,
  body: { label: string; body: BodyInit | null; type?: string } | null,
  headers: Record<string, string> = {},
) {
  const segments = routeSegments(file, API_ROOT);
  const init: RequestInit & { duplex?: string } = { method, headers: { ...headers } };
  if (body && method !== "GET") {
    init.body = body.body;
    (init.headers as Record<string, string>)["content-type"] = body.type ?? "application/json";
  }
  const request = new Request(urlFor(segments, params), init);
  stats.cases++;
  clerk.headers = new Headers(init.headers as Record<string, string>);
  let response: Response;
  try {
    response = await handler(request, { params: Promise.resolve(params) });
  } catch (error) {
    const message = (error as Error)?.message ?? String(error);
    if (/NEXT_REDIRECT|REDIRECT_TO_SIGN_IN|NEXT_NOT_FOUND/.test(message)) return;
    stats.failures.push({ route: segments.join("/"), method, params, body: body?.label ?? "-", status: -1, snippet: message.slice(0, 300) });
    return;
  }
  const text = await readSome(response);
  if (response.status >= 500 && response.status !== 503 || looksLikeLeak(text)) {
    stats.failures.push({ route: segments.join("/"), method, params, body: body?.label ?? "-", status: response.status, snippet: text.slice(0, 300) });
  }
}

async function handlersOf(file: string): Promise<[string, RouteHandler][]> {
  const mod = (await import(/* @vite-ignore */ file)) as Record<string, unknown>;
  return HTTP_METHODS.filter((m) => typeof mod[m] === "function").map((m) => [m, mod[m] as RouteHandler]);
}

describe("api fuzzing", () => {
  it("discovers every route", () => {
    expect(files.length).toBeGreaterThanOrEqual(40);
  });

  for (const file of files) {
    const segments = routeSegments(file, API_ROOT);
    const names = paramNames(segments).map((p) => p.name);
    it(`/${segments.join("/")} survives hostile params and bodies`, { timeout: 240_000 }, async () => {
      const before = stats.failures.length;
      for (const [method, handler] of await handlersOf(file)) {
        for (const name of names) {
          const values = name === "gameId" ? [otherGameId, "00000000-0000-4000-8000-0000000000ff", ...HOSTILE_STRINGS] : HOSTILE_STRINGS;
          for (const value of values) {
            await hit(file, method, handler, paramsFor(segments, { [name]: value }), { label: "plausible", body: "{}" });
          }
          for (const value of PLAUSIBLE[name] ?? []) {
            await hit(file, method, handler, paramsFor(segments, { [name]: value }), { label: "plausible", body: "{}" });
          }
        }
        if (method !== "GET") {
          for (const body of HOSTILE_BODIES) await hit(file, method, handler, paramsFor(segments, {}), body);
          await fc.assert(
            fc.asyncProperty(fc.jsonValue({ maxDepth: 3 }), async (value) => {
              await hit(file, method, handler, paramsFor(segments, {}), { label: `random ${JSON.stringify(value).slice(0, 120)}`, body: JSON.stringify(value) });
            }),
            { numRuns: Number(process.env.FUZZ_RUNS ?? 15) },
          );
        }
        clerk.userId = null;
        await hit(file, method, handler, paramsFor(segments, {}), { label: "signed out", body: "{}" });
        clerk.userId = "fuzz_b";
        await hit(file, method, handler, paramsFor(segments, {}), { label: "other user", body: "{}" });
        await hit(file, method, handler, paramsFor(segments, {}), { label: "cross origin", body: "{}" }, { origin: "https://evil.example", "sec-fetch-site": "cross-site" });
        clerk.userId = "fuzz_a";
      }
      const mine = stats.failures.slice(before);
      if (mine.length) console.log(JSON.stringify(mine.slice(0, 12), null, 1));
      expect(mine).toEqual([]);
      const [other] = await db().select().from(games).where(eq(games.id, otherGameId));
      expect(other?.title).toBe("Theirs");
      expect(other?.deletedAt).toBeNull();
      expect((await db().select({ n: count() }).from(gameVersions).where(eq(gameVersions.gameId, otherGameId)))[0]?.n).toBe(0);
      expect((await db().select({ n: count() }).from(messages).where(eq(messages.gameId, otherGameId)))[0]?.n).toBe(0);
      expect(await ledgerMatchesWallet("fuzz_a")).toBe(true);
      expect(await ledgerMatchesWallet("fuzz_b")).toBe(true);
    });
  }
});
