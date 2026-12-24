import { z } from "zod";

import { ASSET_KINDS } from "@/lib/assets/catalog";
import { assetErrorResponse, limited, ownerId, panelState, privateHeaders } from "@/lib/server/assets/http";
import { dispatchAssetJob } from "@/lib/server/assets/dispatch";
import { createGeneration, toAssetView } from "@/lib/server/assets/service";

type Ctx = { params: Promise<{ gameId: string }> };

/** The Assets panel: this game's assets, what can be generated, and prices. Owner only; everyone else gets 404. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    return Response.json(await panelState(userId, (await params).gameId), { headers: privateHeaders });
  } catch (error) {
    return assetErrorResponse(error);
  }
}

const generateSchema = z.object({
  kind: z.enum(ASSET_KINDS),
  prompt: z.string().min(1).max(600),
  name: z.string().max(60).optional(),
  style: z.string().max(200).optional(),
  seconds: z.number().min(0.5).max(60).optional(),
  height: z.number().min(0.05).max(50).optional(),
  replaceId: z.uuid().optional(),
});

/** Generates an asset in the background (202). The panel polls GET for the result. */
export async function POST(request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    const gameId = (await params).gameId;
    const parsed = generateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Describe the asset you want." }, { status: 400, headers: privateHeaders });
    const blocked = await limited(userId);
    if (blocked) return blocked;
    const asset = await createGeneration({ ownerId: userId, gameId, ...parsed.data });
    await dispatchAssetJob({ assetId: asset.id });
    return Response.json({ asset: toAssetView(asset) }, { status: 202, headers: privateHeaders });
  } catch (error) {
    return assetErrorResponse(error);
  }
}
