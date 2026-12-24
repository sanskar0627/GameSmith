import { serverEnv } from "@/lib/env";
import { contentHeaders, contentType, withStorageShim } from "@/lib/server/games/content";
import { buildFile, contentPath } from "@/lib/server/games/publish";
import { ensureServices } from "@/lib/server/play/service";
import { injectServicesMeta, servicesApiBase } from "@/lib/services/inject";

type Ctx = { params: Promise<{ gameId: string; key: string; path?: string[] }> };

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
  const appUrl = serverEnv().NEXT_PUBLIC_APP_URL;
  const appOrigin = new URL(appUrl).origin;
  let data: Uint8Array = file.data;
  if (contentType(file.path).startsWith("text/html")) {
    let html = withStorageShim(new TextDecoder().decode(file.data));
    if (file.path === "index.html") {
      const { publicKey } = await ensureServices(gameId);
      html = injectServicesMeta(html, { api: servicesApiBase(appUrl), game: gameId, key: publicKey, platform: "web" });
    }
    data = new TextEncoder().encode(html);
  }
  return new Response(data as BodyInit, {
    headers: { ...contentHeaders(file.path, appOrigin), "content-length": String(data.byteLength) },
  });
}

export async function HEAD(request: Request, ctx: Ctx) {
  const res = await GET(request, ctx);
  return new Response(null, { status: res.status, headers: res.headers });
}
