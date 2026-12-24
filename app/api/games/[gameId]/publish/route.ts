import { requireApiUser } from "@/lib/auth";
import { publishGame, publishInfo, unpublishGame } from "@/lib/server/games/publish";
import { noStore, sandboxErrorResponse } from "@/lib/server/sandbox/http";

type Ctx = { params: Promise<{ gameId: string }> };

/** Whether the game is published, which version, and when. Owner only. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    return Response.json(await publishInfo(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}

/** Builds the game and publishes it (also republishes). 409 while the agent works, 422 if the build fails. */
export async function POST(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    return Response.json(await publishGame(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}

/** Takes the game off /play and deletes its builds. */
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { userId } = await requireApiUser();
    return Response.json(await unpublishGame(userId, (await params).gameId), { headers: noStore });
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
