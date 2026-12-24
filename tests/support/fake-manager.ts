import { gzipSync } from "node:zlib";

import { makeTar } from "./archives";

/**
 * In-memory stand-in for the sandbox manager API (sandbox/manager/src/api.ts):
 * start/stop/status, files, archives, named snapshots, copies and builds.
 * Every start (with or without restore) hands out a new preview secret, as
 * the real manager does.
 */
export type FakeManager = ReturnType<typeof fakeManager>;

export function fakeManager() {
  const calls: string[] = [];
  const state = {
    running: false,
    starts: 0,
    files: new Map<string, string>([
      ["package.json", "{}"],
      ["index.html", "<script type=module src=/src/main.ts></script>"],
      ["src/main.ts", "start()"],
    ]),
    snapshots: new Map<string, Map<string, string>>(),
    buildError: null as string | null,
    /** Resolves before `start` answers; tests use it to hold a restore mid-way. */
    gate: null as Promise<void> | null,
    onStart: null as (() => void) | null,
  };

  const gz = (files: Map<string, string>) => gzipSync(makeTar([...files].map(([name, data]) => ({ name, data }))));
  const status = (gameId: string) =>
    state.running
      ? { running: true, previewPath: `/p/${gameId}-secret${String(state.starts).padStart(12, "0")}/`, startedAt: 1, lastActive: 1 }
      : { running: false };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    const body = async () => (init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {});

    if (url.pathname === "/v1/snapshots/copy") {
      const { names } = (await body()) as { names?: string[] };
      const list = names ?? ["latest"];
      return Response.json({ copied: list.length > 0, names: list.filter((n) => state.snapshots.has(n)) });
    }
    const m = /^\/v1\/sandboxes\/([^/]+)(\/[a-z]+)?(?:\/(.*))?$/.exec(url.pathname);
    if (!m) return Response.json({ error: "Not found" }, { status: 404 });
    const gameId = m[1]!;
    const action = m[2] ?? "";
    const rest = m[3] ? decodeURIComponent(m[3]) : "";

    if (action === "" && method === "GET") return Response.json(status(gameId));
    if (action === "/start") {
      state.onStart?.();
      if (state.gate) await state.gate;
      const { restore } = (await body()) as { restore?: string };
      if (restore) {
        const snap = state.snapshots.get(restore);
        if (!snap) return Response.json({ error: "Snapshot not found" }, { status: 404 });
        state.files = new Map(snap);
      }
      state.running = true;
      state.starts++;
      return Response.json(status(gameId));
    }
    if (action === "/stop") {
      state.running = false;
      return Response.json({ running: false });
    }
    if (action === "/snapshots" && method === "POST") {
      if (!state.running) return Response.json({ error: "Sandbox is not running" }, { status: 409 });
      const { name } = (await body()) as { name: string };
      state.snapshots.set(name, new Map(state.files));
      return Response.json({ bytes: 100 });
    }
    if (action === "/snapshots" && method === "GET") {
      const snap = state.snapshots.get(rest);
      if (!snap) return Response.json({ error: "Snapshot not found" }, { status: 404 });
      return new Response(gz(snap));
    }
    if (action === "/archive") return new Response(gz(state.files));
    if (action === "/build") {
      if (!state.running) return Response.json({ error: "Sandbox is not running" }, { status: 409 });
      if (state.buildError) return Response.json({ error: state.buildError }, { status: 422 });
      const main = state.files.get("src/main.ts") ?? "";
      return new Response(
        gz(
          new Map([
            ["index.html", `<!doctype html><script type="module" crossorigin src="./assets/index-abc123.js"></script>`],
            ["assets/index-abc123.js", `/* built */ ${main}`],
            ["assets/sprite.png", "PNGDATA"],
            ...(state.files.has("public/gamesmith.json") ? [["gamesmith.json", state.files.get("public/gamesmith.json")!] as [string, string]] : []),
          ]),
        ),
      );
    }
    if (action === "/files" && !rest) {
      return Response.json({ files: [...state.files.keys()].map((p) => ({ path: p, size: 1, mtime: 0 })) });
    }
    if (action === "/files" && method === "GET") {
      return state.files.has(rest) ? new Response(state.files.get(rest)) : Response.json({ error: "File not found" }, { status: 404 });
    }
    if (action === "/files" && method === "PUT") {
      state.files.set(rest, Buffer.from(await new Response(init?.body).arrayBuffer()).toString());
      return Response.json({ ok: true });
    }
    if (action === "/files" && method === "DELETE") {
      state.files.delete(rest);
      return Response.json({ ok: true });
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  };

  return { calls, state, fetchImpl };
}
