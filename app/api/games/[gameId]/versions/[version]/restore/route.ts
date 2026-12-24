import { requireApiUser } from "@/lib/auth";
import { restoreVersion } from "@/lib/server/games/versions";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string; version: string }> };

/**
 * Restores an old version as a new one ("Restored v2"). History is never
 * rewritten. 409 while the agent is working on the game.
 */
export async function POST(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    const { gameId, version } = await params;
    return Response.json(await restoreVersion(userId, gameId, Number(version)), { status: 201, headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
