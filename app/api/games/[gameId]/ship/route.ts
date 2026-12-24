import { ownerId, privateHeaders, shipErrorResponse } from "@/lib/server/ship/http";
import { shipState } from "@/lib/server/ship/state";

type Ctx = { params: Promise<{ gameId: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const userId = await ownerId();
    return Response.json(await shipState(userId, (await params).gameId), { headers: privateHeaders });
  } catch (error) {
    return shipErrorResponse(error);
  }
}
