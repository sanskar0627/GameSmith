import { runInNewContext } from "node:vm";

import { describe, expect, it, vi } from "vitest";

import viteConfig from "@/sandbox/template/files/vite.config";

type Listener = (event: Record<string, unknown>) => void;
type Posted = { type: string; reason?: string; message?: string };

async function runtimeSource(): Promise<string> {
  const config = viteConfig as unknown as { plugins: { name: string; resolveId?: (id: string) => unknown; load?: (id: string) => unknown }[] };
  const plugin = config.plugins.find((p) => p.name === "gamesmith-runtime")!;
  const id = plugin.resolveId!("virtual:gamesmith-runtime") as string;
  return String(plugin.load!(id));
}

function boot(source: string) {
  const listeners = new Map<string, Listener[]>();
  const hot = new Map<string, Listener>();
  const posted: Posted[] = [];
  const window = {
    parent: { postMessage: (data: Posted) => posted.push(data) },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    __hot: { on: (type: string, fn: Listener) => hot.set(type, fn) },
  };
  runInNewContext(source.replaceAll("import.meta.hot", "__hot"), { ...window, String });
  return {
    posted,
    fire: (type: string, event: Record<string, unknown> = {}) => listeners.get(type)?.forEach((fn) => fn(event)),
    hot: (type: string, payload: Record<string, unknown> = {}) => hot.get(type)?.(payload),
  };
}

describe("preview runtime (sandbox vite.config)", () => {
  it("reports a clean full load so a stale crash overlay clears", async () => {
    vi.useFakeTimers();
    try {
      const page = boot(await runtimeSource());
      page.fire("load");
      expect(page.posted).toEqual([]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(page.posted).toEqual([{ type: "gamesmith:ok", reason: "load" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays quiet after a load that crashed", async () => {
    vi.useFakeTimers();
    try {
      const page = boot(await runtimeSource());
      page.fire("error", { message: "boom", error: { message: "boom", stack: "at main.ts" } });
      page.fire("load");
      await vi.advanceTimersByTimeAsync(2000);
      expect(page.posted.map((p) => p.type)).toEqual(["gamesmith:error"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still clears after a clean hot update", async () => {
    const page = boot(await runtimeSource());
    page.hot("vite:error", { err: { message: "syntax" } });
    page.hot("vite:afterUpdate");
    expect(page.posted.map((p) => p.type)).toEqual(["gamesmith:error", "gamesmith:ok"]);
  });
});
