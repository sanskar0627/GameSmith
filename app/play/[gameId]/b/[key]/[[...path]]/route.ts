import { serverEnv } from "@/lib/env";
import { contentHeaders, contentType, withStorageShim } from "@/lib/server/games/content";
import { buildFile, contentPath } from "@/lib/server/games/publish";

type Ctx = { params: Promise<{ gameId: string; key: string; path?: string[] }> };

/**
 * Published game files (Phase 11). Served without cookies or sessions: the
 * content key in the URL is the capability, and only the game's current
 * published build answers. In production this route lives on its own
 * content domain (PUBLISH_CONTENT_ORIGIN).
 *
 * The CSP `sandbox` directive gives every page an opaque origin even when
 * someone opens a file directly instead of through the play page's
 * sandboxed iframe, so game code can never read GameSmith cookies or call
 * its API as the visitor. Games may only load their own files.
 */

function notFound() {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

export async function GET(_request: Request, { params }: Ctx) {
  const { gameId, key, path: segments } = await params;
  const path = contentPath(segments);
  if (!path) return notFound();
  const file = await buildFile(gameId, key, path);
  if (!file) return notFound();
  const appOrigin = new URL(serverEnv().NEXT_PUBLIC_APP_URL).origin;
  // Pages get the storage shim, so games that read localStorage don't crash in the opaque origin.
  const data = contentType(file.path).startsWith("text/html")
    ? new TextEncoder().encode(withStorageShim(new TextDecoder().decode(file.data)))
    : file.data;
  return new Response(data as BodyInit, {
    headers: { ...contentHeaders(file.path, appOrigin), "content-length": String(data.byteLength) },
  });
}

export async function HEAD(request: Request, ctx: Ctx) {
  const res = await GET(request, ctx);
  return new Response(null, { status: res.status, headers: res.headers });
}
