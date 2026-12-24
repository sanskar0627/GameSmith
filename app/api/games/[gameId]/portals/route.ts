import { portalErrorResponse } from "@/lib/server/portals/http";
import { portalsState } from "@/lib/server/portals/service";
import { ownerId, privateHeaders } from "@/lib/server/ship/http";

type Ctx = { params: Promise<{ gameId: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    return Response.json(await portalsState(userId, (await params).gameId), { headers: privateHeaders });
  } catch (error) {
    return portalErrorResponse(error);
  }
}
