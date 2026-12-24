import { assetErrorResponse, ownerId, privateHeaders } from "@/lib/server/assets/http";
import { deleteAsset, getAsset, toAssetView } from "@/lib/server/assets/service";
import { requireGameAccessFor } from "@/lib/server/games/access";

type Ctx = { params: Promise<{ gameId: string; assetId: string }> };

/** One asset (polled while it generates). Owner only; everyone else gets 404. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { gameId, assetId } = await params;
    await requireGameAccessFor(gameId, userId, "write");
    return Response.json({ asset: toAssetView(await getAsset(userId, gameId, assetId)) }, { headers: privateHeaders });
  } catch (error) {
    return assetErrorResponse(error);
  }
}

/** Removes the asset and its files from the game. Code that still uses the path needs updating. */
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const { gameId, assetId } = await params;
    await deleteAsset(userId, gameId, assetId);
    return new Response(null, { status: 204, headers: privateHeaders });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
