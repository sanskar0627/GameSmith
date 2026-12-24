import { assetErrorResponse, notFound, ownerId, privateHeaders } from "@/lib/server/assets/http";
import { getAsset, readAssetFile } from "@/lib/server/assets/service";
import { requireGameAccessFor } from "@/lib/server/games/access";

type Ctx = { params: Promise<{ gameId: string; assetId: string; file: string }> };

/**
 * `thumb` (256 px WebP) or `file` (the playable file, for previews in the
 * panel and downloads with ?download). Served from storage, so it works
 * while the sandbox sleeps. Owner only. Never rendered as a document: a
 * strict CSP and nosniff on top of the real content type.
 */
export async function GET(request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { gameId, assetId, file } = await params;
    if (file !== "thumb" && file !== "file") return notFound();
    await requireGameAccessFor(gameId, userId, "write");
    const asset = await getAsset(userId, gameId, assetId);
    const data = await readAssetFile(asset, file);
    if (!data) return notFound();
    const download = new URL(request.url).searchParams.has("download");
    const filename = (asset.path ?? "asset").split("/").pop()!.replace(/[^\w.-]/g, "_");
    return new Response(new Uint8Array(data.bytes), {
      headers: {
        ...privateHeaders,
        "content-type": data.type,
        "content-length": String(data.bytes.byteLength),
        "content-security-policy": "default-src 'none'; sandbox",
        "content-disposition": download ? `attachment; filename="${filename}"` : "inline",
      },
    });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
