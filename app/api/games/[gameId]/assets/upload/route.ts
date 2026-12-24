import { isAssetKind, UPLOAD_LIMIT } from "@/lib/assets/catalog";
import { assetErrorResponse, limited, ownerId, privateHeaders } from "@/lib/server/assets/http";
import { dispatchAssetJob } from "@/lib/server/assets/dispatch";
import { createUpload, toAssetView } from "@/lib/server/assets/service";

type Ctx = { params: Promise<{ gameId: string }> };

/**
 * "Use your own": multipart form with `file`, `kind`, optional `name` and
 * `replaceId`. The file is checked by its bytes (not its name), then
 * processed in the background like a generated asset. 202 with the asset.
 */
export async function POST(request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const gameId = (await params).gameId;
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > UPLOAD_LIMIT + 64 * 1024) return Response.json({ error: "Files can be up to 25 MB." }, { status: 413, headers: privateHeaders });
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const kind = form?.get("kind");
    if (!form || !(file instanceof File) || !isAssetKind(kind)) {
      return Response.json({ error: "Choose a file and what kind of asset it is." }, { status: 400, headers: privateHeaders });
    }
    if (file.size > UPLOAD_LIMIT) return Response.json({ error: "Files can be up to 25 MB." }, { status: 413, headers: privateHeaders });
    const blocked = await limited(userId);
    if (blocked) return blocked;
    const name = form.get("name");
    const replaceId = form.get("replaceId");
    const asset = await createUpload({
      ownerId: userId,
      gameId,
      kind,
      filename: file.name.slice(0, 200),
      bytes: new Uint8Array(await file.arrayBuffer()),
      name: typeof name === "string" ? name.slice(0, 60) : undefined,
      replaceId: typeof replaceId === "string" && /^[0-9a-f-]{36}$/i.test(replaceId) ? replaceId : undefined,
    });
    await dispatchAssetJob({ assetId: asset.id });
    return Response.json({ asset: toAssetView(asset) }, { status: 202, headers: privateHeaders });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
