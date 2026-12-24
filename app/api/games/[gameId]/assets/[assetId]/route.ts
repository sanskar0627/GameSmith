import { assetErrorResponse, ownerId, privateHeaders } from "@/lib/server/assets/http";
import { deleteAsset, getAsset, toAssetView } from "@/lib/server/assets/service";
import { requireGameAccessFor } from "@/lib/server/games/access";

type Ctx = { params: Promise<{ gameId: string; assetId: string }> };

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
