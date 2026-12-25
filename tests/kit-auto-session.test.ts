import { afterEach, describe, expect, it, vi } from "vitest";

const META = JSON.stringify({ api: "https://gamesmith.test/api/v1/play", game: "g1", key: "k".repeat(24), platform: "web" });
const saved = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage };

function install(withMeta: boolean) {
  const calls: string[] = [];
  const items = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    },
    window: { addEventListener: () => {} },
    document: {
      addEventListener: () => {},
      querySelector: (selector: string) => (withMeta && selector.includes("gamesmith-services") ? { content: META } : null),
    },
    fetch: vi.fn(async (url: string) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ token: "t", player: { id: "p", name: "Player", named: false }, config: { boards: [] } }), { status: 200 });
    }),
  });
  return calls;
}

afterEach(() => {
  Object.assign(globalThis, saved);
  vi.resetModules();
  vi.useRealTimers();
});

describe("kit services", () => {
  it("opens a session on load when the game is published with services", async () => {
    vi.useFakeTimers({ toFake: ["setInterval"] });
    const calls = install(true);
    await import("@/sandbox/template/files/src/kit/services");
    await vi.waitFor(() => expect(calls).toContain("https://gamesmith.test/api/v1/play/g1/session"));
  });

  it("stays offline in the preview where no services config is injected", async () => {
    const calls = install(false);
    const { startAutomaticSession } = await import("@/sandbox/template/files/src/kit/services");
    expect(startAutomaticSession()).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual([]);
  });
});
