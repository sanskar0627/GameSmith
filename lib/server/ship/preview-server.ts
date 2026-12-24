import "server-only";

import http from "node:http";
import type { AddressInfo } from "node:net";

import type { GameBuild } from "@/lib/db/schema";
import { contentType } from "@/lib/server/games/content";
import { buildFileKey, buildStorage } from "@/lib/server/games/storage";

/**
 * Serves one published build from build storage on 127.0.0.1 (random port)
 * for the headless browser that playtests it and takes store screenshots.
 * Loopback only, read only, closed right after.
 */
export async function servePublishedBuild(build: GameBuild): Promise<{ url: string; close: () => Promise<void> }> {
  const files = new Map(build.files.map((f) => [f.path, f]));
  const server = http.createServer(async (req, res) => {
    try {
      const raw = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname).replace(/^\/+/, "");
      const path = raw === "" ? "index.html" : raw;
      // Browsers ask for a favicon; a 404 would read as a console error in the playtest.
      if (path === "favicon.ico" && !files.has(path)) {
        res.writeHead(204).end();
        return;
      }
      if (!files.has(path) || path.split("/").some((p) => p === ".." || p === ".")) {
        res.writeHead(404).end();
        return;
      }
      const data = await buildStorage().get(buildFileKey(build.gameId, build.id, path));
      if (!data) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": contentType(path), "cache-control": "no-store" });
      res.end(data);
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/index.html`,
    // Drop keep-alive sockets too, or close() waits for the browser's idle connections to time out.
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Every file of a published build, read from storage. */
export async function readBuildFiles(build: GameBuild): Promise<{ path: string; data: Buffer }[]> {
  const out: { path: string; data: Buffer }[] = [];
  for (const file of build.files) {
    const data = await buildStorage().get(buildFileKey(build.gameId, build.id, file.path));
    if (!data) throw new Error(`Published file missing from storage: ${file.path}`);
    out.push({ path: file.path, data: Buffer.from(data) });
  }
  return out;
}
