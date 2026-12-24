import { buildStorage } from "@/lib/server/games/storage";
import { buildByInstallToken } from "@/lib/server/ship/jobs";

type Ctx = { params: Promise<{ token: string }> };

/**
 * The test APK behind an install link (QR code). The token is the
 * capability; it only resolves for a succeeded build of a live game.
 */
export async function GET(_request: Request, { params }: Ctx) {
  const row = await buildByInstallToken((await params).token);
  const data = row?.build.apkKey ? await buildStorage().get(row.build.apkKey) : null;
  if (!row || !data) {
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  const name = `${row.appName.replace(/[^\w-]+/g, "-").toLowerCase() || "game"}-${row.build.versionName}.apk`;
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": "application/vnd.android.package-archive",
      "content-disposition": `attachment; filename="${name}"`,
      "content-length": String(data.byteLength),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    },
  });
}
